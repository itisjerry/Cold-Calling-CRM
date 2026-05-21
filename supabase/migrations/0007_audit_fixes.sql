-- ============================================================================
-- Helio CRM — Audit fixes (P0 + P1 + P2)
-- ============================================================================
--
-- Fixes discovered in the comprehensive audit:
--   P0  profiles_self_update lets agents promote themselves to admin — split.
--   P0  cloudtalk_sync_state had RLS disabled — enabled + admin-only policy.
--   P1  webhook_events RLS enabled but no policies — added service-role pass.
--   P1  daily_call_insights view was SECURITY DEFINER — recreated as INVOKER.
--   P1  SECURITY DEFINER functions exposed to anon — EXECUTE revoked.
--   P1  Functions with mutable search_path — pinned to public, pg_temp.
--   P1  Realtime publication missing calls / sms_messages / webhook_events /
--       missed_call_followups — added.
--   P2  Unindexed foreign keys — indexes added.
--
-- NOTE: `alter type user_role add value 'agent'` and the data migration of
-- existing 'caller' rows were applied separately via execute_sql, because
-- ALTER TYPE ADD VALUE can't run inside a transaction block.

-- ---------- P0: profiles_self_update privilege escalation -------------------
-- Old policy: using (id = auth.uid()) with NO with_check → any user could
-- promote themselves to admin by updating their own row's role column.
-- New behavior: self-update is allowed for cosmetic fields only. Role and
-- org_id changes require admin/manager.
drop policy if exists profiles_self_update on profiles;

create policy profiles_self_cosmetic_update on profiles
  for update
  using (id = auth.uid())
  with check (
    id = auth.uid()
    and role = (select role from profiles where id = auth.uid())
    and org_id is not distinct from (select org_id from profiles where id = auth.uid())
  );

create policy profiles_admin_update on profiles
  for update
  using (is_admin_or_manager())
  with check (is_admin_or_manager());

-- ---------- P0: enable RLS on cloudtalk_sync_state --------------------------
alter table cloudtalk_sync_state enable row level security;

drop policy if exists cloudtalk_sync_state_admin on cloudtalk_sync_state;
create policy cloudtalk_sync_state_admin on cloudtalk_sync_state
  for all
  using (is_admin_or_manager())
  with check (is_admin_or_manager());

-- ---------- P1: webhook_events policies -------------------------------------
-- Service role bypasses RLS, so webhooks keep working. Admins can read for
-- debugging; no one else gets near it.
drop policy if exists webhook_events_admin_select on webhook_events;
create policy webhook_events_admin_select on webhook_events
  for select using (is_admin_or_manager());

-- ---------- P1: daily_call_insights view — SECURITY DEFINER → INVOKER -------
-- Recreate the view with security_invoker=true so it enforces the caller's
-- RLS rather than the creator's. Source SQL is preserved from pg_views.
do $$
declare
  v_src text;
begin
  select definition into v_src
  from pg_views
  where schemaname = 'public' and viewname = 'daily_call_insights';

  if v_src is not null then
    execute 'drop view if exists public.daily_call_insights';
    execute 'create view public.daily_call_insights with (security_invoker = true) as ' || v_src;
  end if;
end $$;

-- ---------- P1: revoke EXECUTE from anon on SECURITY DEFINER functions ------
-- These functions are only meaningful for authenticated users (auth.uid()
-- returns null for anon, so the policy checks they back can't matter), but
-- the lint correctly flags that exposing them via /rest/v1/rpc lets anon
-- probe behavior and `enqueue_missed_call_reminders()` mutates.
revoke execute on function public.current_org_id()                from anon, public;
revoke execute on function public.current_user_role()              from anon, public;
revoke execute on function public.is_admin_or_manager()            from anon, public;
revoke execute on function public.lead_owned_by_me(uuid)           from anon, public;
revoke execute on function public.enqueue_missed_call_reminders()  from anon, public, authenticated;

-- enqueue_missed_call_reminders must only fire from the cron / service role.
-- It's still callable by the service-role client because that bypasses GRANT.

-- ---------- P1: pin mutable search_path on functions ------------------------
-- Without an explicit search_path, a malicious schema could shadow public
-- functions in a SECURITY DEFINER context. Pin all five flagged functions.
alter function public.calls_to_history()           set search_path = public, pg_temp;
alter function public.is_business_hours_ny()       set search_path = public, pg_temp;
alter function public.resolve_missed_callbacks()   set search_path = public, pg_temp;
alter function public.on_lead_urgent()             set search_path = public, pg_temp;
-- normalize_phone is internal-only (trigger) but also flagged in some lints;
-- pinning is harmless when not flagged.
do $$ begin
  begin
    execute 'alter function public.normalize_phone() set search_path = public, pg_temp';
  exception when undefined_function then null;
  end;
end $$;

-- ---------- P1: publish remaining realtime-eligible tables ------------------
do $$
declare tbl text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach tbl in array array[
    'calls', 'sms_messages', 'webhook_events',
    'missed_call_followups', 'cloudtalk_sync_state', 'voicemail_templates'
  ]
  loop
    if exists (select 1 from pg_class where relname = tbl and relkind = 'r')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;

-- ---------- P2: indexes for unindexed foreign keys --------------------------
create index if not exists lead_history_by_user_idx on lead_history (by_user);
create index if not exists leads_deleted_by_idx     on leads        (deleted_by) where deleted_by is not null;

-- ---------- P2: leaked-password protection ----------------------------------
-- Toggle this in Supabase Dashboard → Auth → Settings → "Check passwords
-- against HaveIBeenPwned". Not exposed via SQL.
