-- ============================================================================
-- Helio CRM — Seed (real-data mode)
-- Demo lead/task/project rows removed 2026-05-19. The CRM now runs on real data
-- only. This file just ensures the org + settings rows exist; users are added
-- via the admin UI or Supabase auth admin API.
-- ============================================================================

insert into orgs (id, name) values
  ('00000000-0000-0000-0000-000000000001', 'Helio Demo Agency')
  on conflict (id) do nothing;

insert into org_settings (org_id) values ('00000000-0000-0000-0000-000000000001')
  on conflict (org_id) do nothing;
