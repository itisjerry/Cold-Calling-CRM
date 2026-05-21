-- ============================================================================
-- Helio CRM — Soft delete + Recycle Bin
-- ============================================================================
--
-- Replaces hard-delete on leads with a soft-delete (deleted_at timestamp). Once
-- a lead lands in the CRM it stays there forever — even when "deleted" — so
-- future imports can still detect it as a duplicate and we don't accidentally
-- re-import a number an admin has already chosen to throw away.
--
-- Cleanup of truly-old recycled leads is a manual choice; we don't auto-purge.

alter table leads
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references profiles(id) on delete set null;

-- The leads list / sandbox / not-interested views all need fast "active only"
-- filtering. A partial index keeps that hot path identical to before.
create index if not exists leads_org_active_idx
  on leads (org_id, created_at desc)
  where deleted_at is null;

-- Dedupe lookup (smart-import + commit-import) scans by org + phone/email
-- across *all* states, including recycled, so we keep a non-partial index too.
create index if not exists leads_org_phone_all_idx
  on leads (org_id, phone_normalized);
create index if not exists leads_org_email_all_idx
  on leads (org_id, lower(email));
