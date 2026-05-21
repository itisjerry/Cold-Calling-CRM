-- ============================================================================
-- Helio CRM — Real-time everywhere
-- ============================================================================
--
-- Closes the cross-device sync gaps. Before this migration, notifications were
-- entirely in-memory (the SupabaseSync hook subscribed to a channel that had
-- no backing table) and writes to profiles / org_settings never round-tripped.
-- After this migration:
--   - notifications has a real table + RLS so push/read/clear sync across
--     every browser the user has open.
--   - profiles gains an `active` column so deactivating a user from the admin
--     console actually sticks (and propagates to every connected client).
--   - All sync-eligible tables are explicitly published to supabase_realtime
--     so a fresh Supabase project picks them up without dashboard fiddling.

-- ---------- NOTIFICATIONS ----------------------------------------------------
create table if not exists notifications (
  id uuid primary key default uuid_generate_v4(),
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists notifications_user_idx
  on notifications (user_id, created_at desc);
create index if not exists notifications_user_unread_idx
  on notifications (user_id, created_at desc)
  where read_at is null;

alter table notifications enable row level security;

-- Each user only sees their own notifications (admins included — admin doesn't
-- get a magic global feed, just whatever was addressed to them).
drop policy if exists notifications_self_select on notifications;
create policy notifications_self_select on notifications
  for select using (user_id = auth.uid());

-- Org members can INSERT notifications for other org members (that's how admin
-- "push lead to agent" produces an agent-side toast, etc.). We constrain both
-- ends to the same org via current_org_id() so RLS can't be used to inject
-- cross-org noise.
drop policy if exists notifications_org_insert on notifications;
create policy notifications_org_insert on notifications
  for insert with check (
    org_id = current_org_id()
    and user_id in (select id from profiles where org_id = current_org_id())
  );

-- Only the recipient can mark their own notifications read / clear them.
drop policy if exists notifications_self_update on notifications;
create policy notifications_self_update on notifications
  for update using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists notifications_self_delete on notifications;
create policy notifications_self_delete on notifications
  for delete using (user_id = auth.uid());

-- ---------- PROFILES: active flag -------------------------------------------
alter table profiles
  add column if not exists active boolean default true;

-- ---------- ORG SETTINGS: branding + admin-configurable enums ---------------
-- 0001_init stored branding only in client localStorage. To make the admin
-- branding/dispositions/pipeline-stages editor sync across devices we need
-- real columns. Keep them all jsonb so future additions don't need migrations.
alter table org_settings
  add column if not exists branding jsonb default '{}'::jsonb,
  add column if not exists dispositions jsonb,
  add column if not exists pipeline_stages jsonb;

-- ---------- REALTIME PUBLICATION --------------------------------------------
-- Supabase exposes realtime via the `supabase_realtime` publication. New
-- projects create it but tables don't auto-join — we add every sync-eligible
-- table explicitly so a fresh deploy "just works" without dashboard clicks.
do $$
declare
  tbl text;
begin
  -- Create the publication if it doesn't exist (older self-hosted setups).
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;

  foreach tbl in array array[
    'leads', 'lead_history', 'projects', 'tasks', 'reminders',
    'notifications', 'profiles', 'org_settings'
  ]
  loop
    -- alter publication … add table is idempotent only if the table isn't
    -- already a member, so we check first.
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;

-- Realtime UPDATE events only carry the new row by default; setting REPLICA
-- IDENTITY FULL means the payload also includes the previous values, which we
-- don't currently need, but it's cheap insurance against future filter logic
-- that wants to diff. (Leave off for now — keep payload small.)
