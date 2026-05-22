-- Safety net for lead deletes — written after we discovered that 41 leads
-- had been hard-DELETEd from the leads table with no audit trail (lead_history
-- and activity_events were both empty / silently failing). This migration
-- makes it structurally impossible to lose a lead silently again.
--
-- IMPORTANT: this migration does NOT modify any existing row. It only adds
-- schema (a new shadow table, two triggers, three enum values) and replaces
-- one DELETE policy. The 28 currently active leads are untouched.

-- 1. Extend the history_type enum with the lifecycle events that previously
--    had no representation. Adding enum values is a metadata-only change —
--    existing rows that already use call/note/status/stage/import are unaffected.
alter type history_type add value if not exists 'recycle';
alter type history_type add value if not exists 'restore';
alter type history_type add value if not exists 'archive';

-- 2. leads_archive — a shadow table that captures the full row of any lead
--    that gets permanently DELETEd. lead_history rows cascade-delete with the
--    lead, so we ALSO denormalize the key identifying fields here so the
--    archive remains useful even after the cascade fires.
create table if not exists leads_archive (
  archive_id    uuid primary key default uuid_generate_v4(),
  archived_at   timestamptz not null default now(),
  archived_by   uuid,                          -- auth.uid() at delete time
  lead_id       uuid not null,                 -- the deleted lead's id
  org_id        uuid not null,
  name          text,
  company       text,
  phone         text,
  email         text,
  row           jsonb not null                 -- full to_jsonb(old) snapshot
);

create index if not exists leads_archive_org_idx
  on leads_archive (org_id, archived_at desc);
create index if not exists leads_archive_lead_idx
  on leads_archive (lead_id);

-- RLS on the archive — only same-org admins can read it. No one inserts
-- directly; the BEFORE DELETE trigger below is SECURITY DEFINER so it bypasses
-- RLS for the insert path.
alter table leads_archive enable row level security;

drop policy if exists leads_archive_select_admin on leads_archive;
create policy leads_archive_select_admin on leads_archive
  for select
  using (
    org_id = private.current_org_id()
    and exists (
      select 1 from profiles p
      where p.id = auth.uid()
        and p.role = 'admin'::user_role
    )
  );

-- 3. BEFORE DELETE trigger on leads — snapshots the row into leads_archive
--    immediately before the delete commits. Runs SECURITY DEFINER so the
--    insert isn't blocked by RLS even when invoked by a regular role.
create or replace function trg_leads_before_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into leads_archive (
    archived_by, lead_id, org_id, name, company, phone, email, row
  ) values (
    auth.uid(), old.id, old.org_id, old.name, old.company, old.phone, old.email,
    to_jsonb(old)
  );
  return old;
end;
$$;

drop trigger if exists leads_archive_before_delete on leads;
create trigger leads_archive_before_delete
  before delete on leads
  for each row execute function trg_leads_before_delete();

-- 4. AFTER UPDATE trigger on leads.deleted_at — writes a lead_history row
--    whenever a lead is recycled or restored, so the audit trail is captured
--    at the DB level even if the client forgets to (or fails silently to)
--    call addHistory. Skip the insert if deleted_at didn't actually flip
--    (e.g. plain edits to other columns).
create or replace function trg_leads_after_update_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  evt        history_type;
  note_txt   text;
begin
  if old.deleted_at is null and new.deleted_at is not null then
    evt := 'recycle';
    note_txt := coalesce(new.deleted_reason, 'Moved to Recycle Bin');
  elsif old.deleted_at is not null and new.deleted_at is null then
    evt := 'restore';
    note_txt := 'Restored from Recycle Bin';
  else
    -- deleted_at didn't change in a lifecycle-relevant way — bail out.
    return new;
  end if;

  insert into lead_history (lead_id, org_id, by_user, type, note, meta)
  values (
    new.id,
    new.org_id,
    auth.uid(),
    evt,
    note_txt,
    jsonb_build_object(
      'deleted_at', new.deleted_at,
      'deleted_reason', new.deleted_reason,
      'deleted_by', new.deleted_by
    )
  );
  return new;
end;
$$;

drop trigger if exists leads_lifecycle_history on leads;
create trigger leads_lifecycle_history
  after update of deleted_at on leads
  for each row execute function trg_leads_after_update_lifecycle();

-- 5. Tighten the DELETE policy on leads — admins can still permanently delete,
--    but ONLY for rows that are already soft-deleted (deleted_at is not null).
--    Active leads literally cannot be hard-deleted anymore; the Recycle Bin
--    is now the only path. This is what would have prevented the original
--    41-lead loss.
drop policy if exists leads_delete_admin on leads;
create policy leads_delete_admin_recycled_only on leads
  for delete
  using (
    org_id = private.current_org_id()
    and deleted_at is not null
    and exists (
      select 1 from profiles p
      where p.id = auth.uid()
        and p.role = 'admin'::user_role
    )
  );
