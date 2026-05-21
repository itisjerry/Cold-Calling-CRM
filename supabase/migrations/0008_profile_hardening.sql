-- ============================================================================
-- Helio CRM — Profile policy hardening (second-pass audit fixes)
-- ============================================================================
--
-- 0007 fixed UPDATE-side privilege escalation. The second audit pass found:
--   1. profiles_self_insert was wide open — a newly signed-up user with no
--      profile row could INSERT one with role='admin' and any org_id, then be
--      a full admin in that org. Severity: HIGH.
--   2. profiles_self_cosmetic_update only froze role + org_id. cloudtalk_agent_id,
--      email, and active were still self-mutable — an agent could swap their
--      cloudtalk_agent_id to a coworker's value and hijack their inbound calls
--      + missed-call reminders. Severity: MEDIUM.
--
-- This migration closes both. We also tighten the column whitelist by listing
-- exactly which fields a user may change on their own row (full_name,
-- avatar_url, cloudtalk_number, presence). Everything else is admin-only.

-- ---------- Tighten self-insert --------------------------------------------
-- Real profile creation happens via:
--   - /api/users/invite (service-role inserts, bypasses RLS — still works)
--   - SECURITY DEFINER trigger handle_new_user() on auth.users (bypasses RLS)
-- Direct insert from the browser is no longer permitted; remove the open policy.
drop policy if exists profiles_self_insert on profiles;

-- ---------- Tighten self-update --------------------------------------------
drop policy if exists profiles_self_cosmetic_update on profiles;

create policy profiles_self_cosmetic_update on profiles
  for update
  using (id = auth.uid())
  with check (
    id = auth.uid()
    -- Sensitive fields must equal whatever's currently on the row. Any
    -- attempt to change them forces a "row violates RLS check" failure.
    and role               = (select role               from profiles where id = auth.uid())
    and org_id             is not distinct from (select org_id             from profiles where id = auth.uid())
    and active             is not distinct from (select active             from profiles where id = auth.uid())
    and email              is not distinct from (select email              from profiles where id = auth.uid())
    and cloudtalk_agent_id is not distinct from (select cloudtalk_agent_id from profiles where id = auth.uid())
  );
