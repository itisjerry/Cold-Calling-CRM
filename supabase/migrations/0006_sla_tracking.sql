-- ============================================================================
-- Helio CRM — SLA tracking
-- ============================================================================
--
-- sla_hours: org-wide setting for how long a lead can sit without contact
-- before the system pings its owner. Default 48h. Admin can change it from
-- Settings → General.
--
-- last_sla_ping_at: per-lead marker so the hourly cron job doesn't re-notify
-- the owner every hour after the threshold is breached — we only ping once
-- per SLA cycle.

alter table org_settings
  add column if not exists sla_hours int default 48;

alter table leads
  add column if not exists last_sla_ping_at timestamptz;

-- Cron scans leads where (now - greatest(last_contact_at, created_at)) > sla,
-- excluding terminal/sandboxed/recycled. This composite index supports that
-- scan without a sequential read of the whole leads table.
create index if not exists leads_sla_scan_idx
  on leads (org_id, status, sandboxed, deleted_at, last_contact_at)
  where deleted_at is null and sandboxed = false;
