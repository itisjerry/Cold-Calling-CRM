// Thin singleton that lets the (otherwise Supabase-unaware) zustand store fire
// background writes whenever the UI mutates a lead / task / reminder / history.
//
// Set the context once at sign-in (org_id + supa_user_id from the profile),
// then store actions call persistX(...) helpers below — they no-op until
// the context is set.

import { createSupabaseBrowserClient } from "./supabase/client";
import { normalizePhone } from "./utils";
import type {
  Lead, LeadHistory, Project, Task, Reminder, Notification, User, OrgSettings,
  Message, UpdateRequest, ActivityEvent,
} from "@/types";

type SyncCtx = { orgId: string | null; userId: string | null };
let _ctx: SyncCtx = { orgId: null, userId: null };

// Echo handling — track our own outgoing writes so we can ignore the matching
// realtime broadcast (it already mutated local state synchronously). Counter
// per id so concurrent rapid edits don't drop legitimate other-client events.
const inflightLocalWrites = new Map<string, number>();

export function setSyncContext(orgId: string | null, userId: string | null) {
  _ctx = { orgId, userId };
}
export function syncContext() { return _ctx; }
export function isSyncActive() { return !!_ctx.orgId; }

// Call BEFORE sending a local write to Supabase. The realtime echo of this
// write will then be skipped in the subscriber.
export function markLocalWrite(id: string) {
  inflightLocalWrites.set(id, (inflightLocalWrites.get(id) ?? 0) + 1);
  // Safety net: if the echo never comes back (network issue), expire the
  // marker so future events for this id aren't permanently suppressed.
  setTimeout(() => {
    const n = (inflightLocalWrites.get(id) ?? 0) - 1;
    if (n <= 0) inflightLocalWrites.delete(id);
    else inflightLocalWrites.set(id, n);
  }, 10_000);
}

// Call from the realtime subscriber. Returns true if this event is our own
// echo (skip applyRealtime to avoid the unnecessary render) and decrements
// the counter. False means it's from another client — apply normally.
export function consumeLocalEcho(id: string): boolean {
  const n = inflightLocalWrites.get(id) ?? 0;
  if (n <= 0) return false;
  if (n - 1 <= 0) inflightLocalWrites.delete(id);
  else inflightLocalWrites.set(id, n - 1);
  return true;
}


// ===== Mappers: local store types → Supabase row inserts =====

function leadToSupa(l: Lead, orgId: string) {
  return {
    id: l.id,
    org_id: orgId,
    owner_id: l.owner_id,
    name: l.name,
    company: l.company,
    title: l.title,
    email: l.email,
    phone: l.phone,
    phone_normalized: l.phone_normalized ?? (l.phone ? normalizePhone(l.phone) : null),
    // Always write the array — undefined would let the DB default kick in,
    // which is OK for inserts but loses edits on subsequent upserts.
    additional_phones: l.additional_phones ?? [],
    city: l.city,
    state: l.state,
    country: l.country,
    timezone: l.timezone,
    industry: l.industry,
    service_interest: l.service_interest,
    source: l.source,
    tags: l.tags,
    status: l.status as any,
    temperature: l.temperature as any,
    pipeline: l.pipeline as any,
    score: l.score,
    attempts: l.attempts,
    budget: l.budget,
    decision_maker: l.decision_maker,
    next_callback_at: l.next_callback_at,
    last_contact_at: l.last_contact_at,
    notes: l.notes,
    scenario: l.scenario,
    priority: l.priority as any,
    service_category: l.service_category,
    sandbox_reason: l.sandbox_reason,
    deleted_reason: l.deleted_reason,
    deleted_at: l.deleted_at,
    deleted_by: l.deleted_by,
    // Lifecycle fields the auto-scheduler + sandbox + not-interested flows
    // depend on. Missing them silently lost data on every write.
    next_attempt_at: l.next_attempt_at,
    sandboxed: l.sandboxed,
    not_interested_reason: l.not_interested_reason,
    created_at: l.created_at,
    updated_at: l.updated_at,
  };
}

function historyToSupa(h: LeadHistory, orgId: string) {
  return {
    id: h.id,
    org_id: orgId,
    lead_id: h.lead_id,
    by_user: h.by_user,
    type: h.type as any,
    disposition: h.disposition,
    note: h.note,
    meta: h.meta as any,
    created_at: h.created_at,
  };
}

function taskToSupa(t: Task, orgId: string) {
  return {
    id: t.id,
    org_id: orgId,
    user_id: t.user_id,
    title: t.title,
    description: t.description,
    due_at: t.due_at,
    priority: t.priority as any,
    lead_id: t.lead_id,
    project_id: t.project_id,
    done: t.done,
    created_at: t.created_at,
  };
}

function reminderToSupa(r: Reminder, orgId: string) {
  return {
    id: r.id,
    org_id: orgId,
    user_id: r.user_id,
    lead_id: r.lead_id,
    message: r.message,
    fires_at: r.fires_at,
    done: r.done,
    created_at: r.created_at,
  };
}

function projectToSupa(p: Project, orgId: string) {
  return {
    id: p.id,
    org_id: orgId,
    lead_id: p.lead_id,
    owner_id: p.owner_id,
    name: p.name,
    stage: p.stage as any,
    value: p.value,
    start_date: p.start_date,
    due_date: p.due_date,
    notes: p.notes,
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

// ===== Persist helpers (fire-and-forget; we don't await UI rendering on them) =====

// Supabase query builders are thenable — wrap with Promise.resolve to await.
// Background writes used to silently swallow every error. That is exactly how
// we ended up with an empty audit log when 41 leads were destroyed — every
// activity_events / lead_history insert was failing without anyone seeing it.
// Now we log to the browser console (and capture Supabase's `error` field on
// the resolved response too, since the .then path returns { error } instead
// of throwing). The UI still doesn't block on these — they remain async — but
// the failure is visible the next time anyone opens devtools.
function safe(b: any, opName?: string) {
  Promise.resolve(b)
    .then((res: any) => {
      if (res && typeof res === "object" && "error" in res && res.error) {
        // eslint-disable-next-line no-console
        console.warn(`[supabase-sync] ${opName ?? "background write"} failed:`, res.error);
      }
    })
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.warn(`[supabase-sync] ${opName ?? "background write"} threw:`, err);
    });
}

// Leads are never hard-deleted — see store.deleteLead. The legacy "delete"
// mode is mapped to a soft-delete upsert so any old call sites stay safe.
export function persistLead(lead: Lead, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId) return;
  markLocalWrite(lead.id);
  const supa = createSupabaseBrowserClient();
  const row = leadToSupa(
    mode === "delete" && !lead.deleted_at
      ? { ...lead, deleted_at: new Date().toISOString(), deleted_by: _ctx.userId }
      : lead,
    _ctx.orgId,
  );
  safe(supa.from("leads").upsert(row), `persistLead:${mode}`);
}

export function persistLeadsBulk(leads: Lead[]) {
  if (!_ctx.orgId || leads.length === 0) return;
  leads.forEach((l) => markLocalWrite(l.id));
  const supa = createSupabaseBrowserClient();
  safe(supa.from("leads").upsert(leads.map((l) => leadToSupa(l, _ctx.orgId!))), `persistLeadsBulk:${leads.length}`);
}

// Awaitable variants for destructive lifecycle changes (Recycle Bin / Restore).
// Unlike persistLead, these RESOLVE only after Supabase confirms the write
// (or REJECT with the actual Supabase error). The UI awaits these before
// showing a success toast — so a user can't refresh the page while a
// soft-delete is still on the wire, which was the root cause of leads
// silently coming back from the Recycle Bin after a refresh.
//
// When the sync context isn't set (not signed in, demo mode, or
// SupabaseSync hasn't finished hydrating yet) these resolve as no-ops —
// the local optimistic state is the source of truth in that case, the
// zustand persist middleware keeps it in localStorage, and the hydration
// safety net in SupabaseSync replays the write the next time sync starts.
// We deliberately don't throw — surfacing "Sync not active" as an error
// would block legitimate local-only edits in demo mode and during the
// brief post-load window before profile fetch completes.
export async function persistLeadAwait(lead: Lead): Promise<void> {
  if (!_ctx.orgId) return;
  markLocalWrite(lead.id);
  const supa = createSupabaseBrowserClient();
  const { error } = await supa.from("leads").upsert(leadToSupa(lead, _ctx.orgId));
  if (error) {
    // eslint-disable-next-line no-console
    console.warn("[supabase-sync] persistLeadAwait failed:", error);
    throw error;
  }
}

export async function persistLeadsBulkAwait(leads: Lead[]): Promise<void> {
  if (!_ctx.orgId) return;
  if (leads.length === 0) return;
  leads.forEach((l) => markLocalWrite(l.id));
  const supa = createSupabaseBrowserClient();
  const { error } = await supa
    .from("leads")
    .upsert(leads.map((l) => leadToSupa(l, _ctx.orgId!)));
  if (error) {
    // eslint-disable-next-line no-console
    console.warn(`[supabase-sync] persistLeadsBulkAwait(${leads.length}) failed:`, error);
    throw error;
  }
}

export function persistHistory(h: LeadHistory) {
  if (!_ctx.orgId) return;
  markLocalWrite(h.id);
  const supa = createSupabaseBrowserClient();
  safe(supa.from("lead_history").upsert(historyToSupa(h, _ctx.orgId)), `persistHistory:${h.type}`);
}

export function persistTask(t: Task, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId) return;
  markLocalWrite(t.id);
  const supa = createSupabaseBrowserClient();
  if (mode === "delete") {
    safe(supa.from("tasks").delete().eq("id", t.id));
  } else {
    safe(supa.from("tasks").upsert(taskToSupa(t, _ctx.orgId)));
  }
}

export function persistReminder(r: Reminder, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId) return;
  markLocalWrite(r.id);
  const supa = createSupabaseBrowserClient();
  if (mode === "delete") {
    safe(supa.from("reminders").delete().eq("id", r.id));
  } else {
    safe(supa.from("reminders").upsert(reminderToSupa(r, _ctx.orgId)));
  }
}

export function persistProject(p: Project, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId) return;
  markLocalWrite(p.id);
  const supa = createSupabaseBrowserClient();
  if (mode === "delete") {
    safe(supa.from("projects").delete().eq("id", p.id));
  } else {
    safe(supa.from("projects").upsert(projectToSupa(p, _ctx.orgId)));
  }
}

// ----- Notifications --------------------------------------------------------
// pushNotification, markNotificationRead, clearNotification all route through
// these helpers so every browser the recipient has open updates within a
// realtime round-trip.
function notificationToSupa(n: Notification, orgId: string) {
  return {
    id: n.id,
    org_id: orgId,
    user_id: n.user_id,
    kind: n.kind,
    title: n.title,
    body: n.body,
    link: n.link,
    read_at: n.read_at,
    created_at: n.created_at,
  };
}

export function persistNotification(n: Notification, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId) return;
  markLocalWrite(n.id);
  const supa = createSupabaseBrowserClient();
  if (mode === "delete") {
    safe(supa.from("notifications").delete().eq("id", n.id));
  } else {
    safe(supa.from("notifications").upsert(notificationToSupa(n, _ctx.orgId)));
  }
}

export function persistNotificationsBulk(notes: Notification[]) {
  if (!_ctx.orgId || notes.length === 0) return;
  notes.forEach((n) => markLocalWrite(n.id));
  const supa = createSupabaseBrowserClient();
  safe(supa.from("notifications").upsert(notes.map((n) => notificationToSupa(n, _ctx.orgId!))));
}

// ----- Profiles (users in store terms) --------------------------------------
// Real user creation happens server-side via /api/users/invite (the old
// local-only addUser was removed). Self-updates of cosmetic fields go via
// the client; role/active changes require an admin (enforced by the split
// profiles_self_cosmetic_update / profiles_admin_update policies in
// migration 0007_audit_fixes).
export function persistProfile(u: User) {
  if (!_ctx.orgId) return;
  markLocalWrite(u.id);
  const supa = createSupabaseBrowserClient();
  safe(
    supa.from("profiles")
      .update({ full_name: u.full_name, role: u.role, active: u.active })
      .eq("id", u.id),
  );
}

// ----- Org settings ---------------------------------------------------------
// updateSettings + updateBranding both end up here. Branding lives inside the
// settings.branding jsonb so it rides the same row update.
export function persistSettings(s: OrgSettings) {
  if (!_ctx.orgId) return;
  const supa = createSupabaseBrowserClient();
  safe(
    supa.from("org_settings").upsert({
      org_id: _ctx.orgId,
      call_window_start: s.call_window_start,
      call_window_end: s.call_window_end,
      boost_tue_thu: s.boost_tue_thu,
      revival_attempts: s.revival_attempts,
      old_days: s.old_days,
      sla_hours: s.sla_hours ?? 48,
      scoring: s.scoring as any,
      // branding + dispositions + pipeline_stages all live in jsonb cols.
      // Use a stringified pass-through so the DB doesn't need to know about
      // every UI knob — the columns are flexible jsonb in 0001_init.
      ...(s.branding   !== undefined ? { branding: s.branding as any }   : {}),
      ...(s.dispositions    !== undefined ? { dispositions: s.dispositions as any }    : {}),
      ...(s.pipeline_stages !== undefined ? { pipeline_stages: s.pipeline_stages as any } : {}),
    }),
  );
}

// ----- Messages -------------------------------------------------------------
function messageToSupa(m: Message, orgId: string) {
  return {
    id: m.id,
    org_id: orgId,
    from_user: m.from_user,
    to_user: m.to_user,
    body: m.body,
    lead_id: m.lead_id,
    project_id: m.project_id,
    read_at: m.read_at,
    created_at: m.created_at,
  };
}

export function persistMessage(m: Message) {
  if (!_ctx.orgId) return;
  markLocalWrite(m.id);
  const supa = createSupabaseBrowserClient();
  safe(supa.from("messages").upsert(messageToSupa(m, _ctx.orgId)));
}

export function persistMessagesBulk(msgs: Message[]) {
  if (!_ctx.orgId || msgs.length === 0) return;
  msgs.forEach((m) => markLocalWrite(m.id));
  const supa = createSupabaseBrowserClient();
  safe(supa.from("messages").upsert(msgs.map((m) => messageToSupa(m, _ctx.orgId!))));
}

// ----- Update Requests ------------------------------------------------------
function updateRequestToSupa(r: UpdateRequest, orgId: string) {
  return {
    id: r.id,
    org_id: orgId,
    requester_id: r.requester_id,
    agent_id: r.agent_id,
    lead_id: r.lead_id,
    project_id: r.project_id,
    question: r.question,
    reply: r.reply,
    status: r.status as any,
    due_at: r.due_at,
    answered_at: r.answered_at,
    created_at: r.created_at,
  };
}

export function persistUpdateRequest(r: UpdateRequest) {
  if (!_ctx.orgId) return;
  markLocalWrite(r.id);
  const supa = createSupabaseBrowserClient();
  safe(supa.from("update_requests").upsert(updateRequestToSupa(r, _ctx.orgId)));
}

// ----- Activity Events ------------------------------------------------------
// Activity is high-volume — every lead update / call log fires one. We use a
// straight insert (not upsert) since events are append-only and never edited.
function activityToSupa(e: ActivityEvent, orgId: string) {
  return {
    id: e.id,
    org_id: orgId,
    actor_id: e.actor_id,
    kind: e.kind,
    target_table: e.target_table,
    target_id: e.target_id,
    payload: e.payload as any,
    created_at: e.created_at,
  };
}

export function persistActivity(e: ActivityEvent) {
  if (!_ctx.orgId) return;
  markLocalWrite(e.id);
  const supa = createSupabaseBrowserClient();
  // Tag this one explicitly — activity_events being silently empty was the
  // smoking gun that hid the 41-lead loss. If RLS or schema starts rejecting
  // these again we want a visible warning, not a silent gap.
  safe(supa.from("activity_events").insert(activityToSupa(e, _ctx.orgId)), `persistActivity:${e.kind}`);
}
