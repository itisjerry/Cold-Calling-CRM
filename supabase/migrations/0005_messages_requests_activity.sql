-- ============================================================================
-- Helio CRM — Messages, Update Requests, Activity Events (real-time everywhere)
-- ============================================================================
--
-- Closes the last cross-device sync gaps:
--   - messages         → admin↔agent DM thread
--   - update_requests  → admin asks agent a question, agent replies, admin acks
--   - activity_events  → org-wide audit log
--
-- All three are published to supabase_realtime at the bottom of this migration.

-- ---------- MESSAGES --------------------------------------------------------
create table if not exists messages (
  id uuid primary key default uuid_generate_v4(),
  org_id uuid not null references orgs(id) on delete cascade,
  from_user uuid not null references profiles(id) on delete cascade,
  to_user   uuid not null references profiles(id) on delete cascade,
  body text not null,
  lead_id uuid references leads(id) on delete set null,
  project_id uuid references projects(id) on delete set null,
  read_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists messages_pair_idx on messages (org_id, from_user, to_user, created_at desc);
create index if not exists messages_inbox_idx on messages (to_user, created_at desc) where read_at is null;

alter table messages enable row level security;

-- A user can read any message in their org that they sent OR received.
drop policy if exists messages_select on messages;
create policy messages_select on messages for select using (
  org_id = current_org_id()
  and (from_user = auth.uid() or to_user = auth.uid())
);

-- A user can only insert messages where they are the sender, addressed to
-- someone in the same org.
drop policy if exists messages_insert on messages;
create policy messages_insert on messages for insert with check (
  org_id = current_org_id()
  and from_user = auth.uid()
  and to_user in (select id from profiles where org_id = current_org_id())
);

-- A user can mark messages they received as read (i.e. set read_at). The
-- with check matches the using clause so they can't impersonate someone else.
drop policy if exists messages_update_recipient on messages;
create policy messages_update_recipient on messages for update
  using (to_user = auth.uid())
  with check (to_user = auth.uid());

-- ---------- UPDATE REQUESTS -------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'update_request_status') then
    create type update_request_status as enum ('pending', 'answered', 'acknowledged');
  end if;
end $$;

create table if not exists update_requests (
  id uuid primary key default uuid_generate_v4(),
  org_id uuid not null references orgs(id) on delete cascade,
  requester_id uuid not null references profiles(id) on delete cascade,
  agent_id     uuid not null references profiles(id) on delete cascade,
  lead_id      uuid references leads(id)    on delete set null,
  project_id   uuid references projects(id) on delete set null,
  question text not null,
  reply text,
  status update_request_status not null default 'pending',
  due_at timestamptz,
  answered_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists update_requests_agent_idx on update_requests (agent_id, status, created_at desc);
create index if not exists update_requests_requester_idx on update_requests (requester_id, status, created_at desc);

alter table update_requests enable row level security;

-- Both parties can read.
drop policy if exists ur_select on update_requests;
create policy ur_select on update_requests for select using (
  org_id = current_org_id()
  and (requester_id = auth.uid() or agent_id = auth.uid())
);

-- Requester creates (typically the admin).
drop policy if exists ur_insert on update_requests;
create policy ur_insert on update_requests for insert with check (
  org_id = current_org_id()
  and requester_id = auth.uid()
  and agent_id in (select id from profiles where org_id = current_org_id())
);

-- Either side can update: agent sets reply/answered_at, requester sets ack.
drop policy if exists ur_update on update_requests;
create policy ur_update on update_requests for update
  using (org_id = current_org_id() and (requester_id = auth.uid() or agent_id = auth.uid()))
  with check (org_id = current_org_id() and (requester_id = auth.uid() or agent_id = auth.uid()));

-- ---------- ACTIVITY EVENTS -------------------------------------------------
create table if not exists activity_events (
  id uuid primary key default uuid_generate_v4(),
  org_id uuid not null references orgs(id) on delete cascade,
  actor_id uuid references profiles(id) on delete set null,
  kind text not null,
  target_table text,
  target_id text,
  payload jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create index if not exists activity_org_time_idx on activity_events (org_id, created_at desc);
create index if not exists activity_kind_idx on activity_events (org_id, kind, created_at desc);
create index if not exists activity_actor_idx on activity_events (actor_id, created_at desc);

alter table activity_events enable row level security;

-- Everyone in the org sees the activity feed (it's an audit log, not personal).
drop policy if exists activity_select on activity_events;
create policy activity_select on activity_events for select using (org_id = current_org_id());

-- Any signed-in org member can append, but only as themselves — actor_id must
-- match the calling user. Prevents someone from forging events under another
-- user's name. Service role still bypasses for system/webhook events.
drop policy if exists activity_insert on activity_events;
create policy activity_insert on activity_events for insert with check (
  org_id = current_org_id()
  and (actor_id is null or actor_id = auth.uid())
);

-- ---------- REALTIME PUBLICATION --------------------------------------------
-- Add the three new tables to supabase_realtime (idempotent — same pattern
-- as 0004).
do $$
declare tbl text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach tbl in array array['messages', 'update_requests', 'activity_events']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
