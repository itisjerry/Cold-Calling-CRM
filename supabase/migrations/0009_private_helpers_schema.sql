-- ============================================================================
-- Helio CRM — Move SECURITY DEFINER helpers to a non-API schema
-- ============================================================================
--
-- Supabase advisor 0029 flags any SECURITY DEFINER function that authenticated
-- users can call via /rest/v1/rpc. Our four helpers (current_org_id,
-- current_user_role, is_admin_or_manager, lead_owned_by_me) are intentionally
-- callable inside RLS policies, but they have no business being exposed as
-- RPC endpoints.
--
-- PostgREST only exposes schemas in the `db-schemas` config (default: public).
-- Moving the functions to a `private` schema removes the RPC surface without
-- breaking any policy — function references in pg_policies are stored by OID,
-- and ALTER FUNCTION ... SET SCHEMA is OID-preserving, so existing policies
-- auto-update to use `private.fn_name()` without a rewrite.

create schema if not exists private;
grant usage on schema private to anon, authenticated, service_role;

alter function public.current_org_id()              set schema private;
alter function public.current_user_role()           set schema private;
alter function public.is_admin_or_manager()         set schema private;
alter function public.lead_owned_by_me(uuid)        set schema private;

-- Re-pin search_path (SET SCHEMA preserves attributes but explicit re-set is
-- cheap insurance against linter complaints).
alter function private.current_org_id()             set search_path = public, pg_temp;
alter function private.current_user_role()          set search_path = public, pg_temp;
alter function private.is_admin_or_manager()        set search_path = public, pg_temp;
alter function private.lead_owned_by_me(uuid)       set search_path = public, pg_temp;

-- RLS policies evaluate in the calling role's context, so the role needs
-- EXECUTE on the helper. service_role bypasses RLS but explicit grant is
-- consistent.
grant execute on function private.current_org_id()              to authenticated, service_role;
grant execute on function private.current_user_role()           to authenticated, service_role;
grant execute on function private.is_admin_or_manager()         to authenticated, service_role;
grant execute on function private.lead_owned_by_me(uuid)        to authenticated, service_role;

-- NOTE: pg_net (advisor 0014, extension_in_public) cannot be moved with
-- ALTER EXTENSION ... SET SCHEMA — Supabase's pg_net is locked. The clean
-- fix would be DROP + CREATE in `extensions` schema, but that's invasive on
-- a managed extension. Left in place; advisor warning is informational.
