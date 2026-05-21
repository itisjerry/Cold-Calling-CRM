-- ============================================================================
-- Helio CRM — Lead category + lifecycle reason fields
-- ============================================================================
--
-- service_category: short, filterable label for what the lead actually needs
--   (Web Design, SEO, SMM, etc.). AI fills it on import; admin can override.
-- sandbox_reason:   why a lead landed in the Sandbox (auto-sandbox writes
--   "Reached N attempts"; manual sandbox lets the agent pick or type).
-- deleted_reason:   why a lead was sent to the Recycle Bin (admin picks from
--   presets or types a custom reason). Powers filtering inside the bin.

alter table leads
  add column if not exists service_category text,
  add column if not exists sandbox_reason text,
  add column if not exists deleted_reason text;

create index if not exists leads_org_service_category_idx
  on leads (org_id, service_category)
  where deleted_at is null;
