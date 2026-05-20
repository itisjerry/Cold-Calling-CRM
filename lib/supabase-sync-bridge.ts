// Thin singleton that lets the (otherwise Supabase-unaware) zustand store fire
// background writes whenever the UI mutates a lead / task / reminder / history.
//
// Set the context once at sign-in (org_id + supa_user_id from the profile),
// then store actions call persistX(...) helpers below — they no-op until
// the context is set.

import { createSupabaseBrowserClient } from "./supabase/client";
import { normalizePhone } from "./utils";
import type { Lead, LeadHistory, Project, Task, Reminder } from "@/types";

type SyncCtx = { orgId: string | null; userId: string | null };
let _ctx: SyncCtx = { orgId: null, userId: null };
const echoIgnore = new Set<string>(); // realtime echoes of our own writes

export function setSyncContext(orgId: string | null, userId: string | null) {
  _ctx = { orgId, userId };
}
export function syncContext() { return _ctx; }
export function isSyncActive() { return !!_ctx.orgId; }

export function markReceivedFromRealtime(id: string) {
  echoIgnore.add(id);
  // expire after 5s — long enough to bridge the round-trip
  setTimeout(() => echoIgnore.delete(id), 5000);
}
export function shouldSkipPersist(id: string) { return echoIgnore.has(id); }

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
function safe(b: any) {
  Promise.resolve(b).catch(() => { /* swallow background errors */ });
}

export function persistLead(lead: Lead, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId || shouldSkipPersist(lead.id)) return;
  const supa = createSupabaseBrowserClient();
  if (mode === "delete") {
    safe(supa.from("leads").delete().eq("id", lead.id));
  } else {
    safe(supa.from("leads").upsert(leadToSupa(lead, _ctx.orgId)));
  }
}

export function persistLeadsBulk(leads: Lead[]) {
  if (!_ctx.orgId || leads.length === 0) return;
  const supa = createSupabaseBrowserClient();
  safe(supa.from("leads").upsert(leads.map((l) => leadToSupa(l, _ctx.orgId!))));
}

export function persistHistory(h: LeadHistory) {
  if (!_ctx.orgId || shouldSkipPersist(h.id)) return;
  const supa = createSupabaseBrowserClient();
  safe(supa.from("lead_history").upsert(historyToSupa(h, _ctx.orgId)));
}

export function persistTask(t: Task, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId || shouldSkipPersist(t.id)) return;
  const supa = createSupabaseBrowserClient();
  if (mode === "delete") {
    safe(supa.from("tasks").delete().eq("id", t.id));
  } else {
    safe(supa.from("tasks").upsert(taskToSupa(t, _ctx.orgId)));
  }
}

export function persistReminder(r: Reminder, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId || shouldSkipPersist(r.id)) return;
  const supa = createSupabaseBrowserClient();
  if (mode === "delete") {
    safe(supa.from("reminders").delete().eq("id", r.id));
  } else {
    safe(supa.from("reminders").upsert(reminderToSupa(r, _ctx.orgId)));
  }
}

export function persistProject(p: Project, mode: "upsert" | "delete" = "upsert") {
  if (!_ctx.orgId || shouldSkipPersist(p.id)) return;
  const supa = createSupabaseBrowserClient();
  if (mode === "delete") {
    safe(supa.from("projects").delete().eq("id", p.id));
  } else {
    safe(supa.from("projects").upsert(projectToSupa(p, _ctx.orgId)));
  }
}
