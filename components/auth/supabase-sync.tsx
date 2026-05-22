"use client";
import * as React from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useStore } from "@/lib/store";
import {
  setSyncContext, consumeLocalEcho,
  persistLeadsBulkAwait,
} from "@/lib/supabase-sync-bridge";
import type { Lead } from "@/types";

/**
 * Mounts inside the app layout. On first render after sign-in:
 *   1. Reads the signed-in user + their profile (org_id).
 *   2. Sets the sync bridge context so every store mutation also writes to Supabase.
 *   3. Fetches all rows from leads / lead_history / projects / tasks / reminders
 *      for the org and replaces the local store with them. (Cleans stale demo.)
 *   4. Subscribes to Supabase Realtime on the same tables. Inserts/updates/deletes
 *      flow into the store via applyRealtime().
 */
export function SupabaseSync() {
  const hydrate = useStore((s) => s.hydrateFromSupabase);
  const applyRealtime = useStore((s) => s.applyRealtime);
  const wipe = useStore((s) => s.wipe);

  React.useEffect(() => {
    let cancelled = false;
    const supa = createSupabaseBrowserClient();
    const channels: any[] = [];

    (async () => {
      const { data: { user } } = await supa.auth.getUser();
      if (!user || cancelled) return;

      const { data: profile } = await supa
        .from("profiles")
        .select("id, org_id")
        .eq("id", user.id)
        .single();
      if (!profile?.org_id || cancelled) return;

      setSyncContext(profile.org_id, profile.id);

      // If localStorage still has the legacy demo data ("demo" org or local seed-* ids),
      // wipe it so the Supabase hydrate isn't polluted with stale rows.
      const s = useStore.getState();
      const hasStaleDemo =
        s.leads.some((l) => l.org_id === "demo" || l.id.startsWith("seed-")) ||
        s.history.some((h) => h.org_id === "demo") ||
        s.tasks.some((t) => t.org_id === "demo") ||
        s.reminders.some((r) => r.org_id === "demo") ||
        s.projects.some((p) => p.org_id === "demo");
      if (hasStaleDemo) wipe();

      // 1. Initial hydration — replace local store with Supabase truth.
      // Active leads are partitioned from recycled (soft-deleted) ones so every
      // existing list/view stays free of recycle-bin rows without a downstream
      // filter at each call site.
      const [
        activeLeadsRes, recycledLeadsRes, histRes, projRes, taskRes, remRes,
        notifRes, profilesRes, settingsRes, msgRes, urRes, activityRes,
      ] = await Promise.all([
        supa.from("leads").select("*").is("deleted_at", null).order("created_at", { ascending: false }).limit(2000),
        supa.from("leads").select("*").not("deleted_at", "is", null).order("deleted_at", { ascending: false }).limit(2000),
        supa.from("lead_history").select("*").order("created_at", { ascending: false }).limit(2000),
        supa.from("projects").select("*").order("created_at", { ascending: false }).limit(500),
        supa.from("tasks").select("*").order("created_at", { ascending: false }).limit(500),
        supa.from("reminders").select("*").order("fires_at", { ascending: true }).limit(500),
        supa.from("notifications").select("*").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(200),
        supa.from("profiles").select("*").eq("org_id", profile.org_id).order("created_at", { ascending: true }),
        supa.from("org_settings").select("*").eq("org_id", profile.org_id).maybeSingle(),
        // messages: only those involving me (RLS enforces it too, but the
        // filter shrinks the payload).
        supa.from("messages").select("*").or(`from_user.eq.${profile.id},to_user.eq.${profile.id}`).order("created_at", { ascending: false }).limit(500),
        // update_requests: same scoping — I'm either the requester or the agent.
        supa.from("update_requests").select("*").or(`requester_id.eq.${profile.id},agent_id.eq.${profile.id}`).order("created_at", { ascending: false }).limit(200),
        // activity: org-wide audit log, cap recent 500 — server pagination is
        // a TODO once volume justifies it.
        supa.from("activity_events").select("*").eq("org_id", profile.org_id).order("created_at", { ascending: false }).limit(500),
      ]);
      if (cancelled) return;

      let serverActive = (activeLeadsRes.data as any[])?.map(coerceLead) ?? [];
      let serverRecycled = (recycledLeadsRes.data as any[])?.map(coerceLead) ?? [];

      // ----- Hydration safety net for in-flight Recycle/Restore writes -------
      //
      // localStorage may be ahead of Supabase if the user closed the tab (or
      // their network blipped) before a soft-delete / restore write landed.
      // For each lead present in BOTH the local store and the Supabase fetch,
      // we compare updated_at and trust whichever is newer.
      //
      // If localStorage is newer AND the lifecycle bucket disagrees, we move
      // the lead into the local-truth bucket AND fire a background replay so
      // Supabase eventually catches up.
      //
      // This is what prevents "I recycled some leads then closed the tab and
      // when I came back they were active again" — even in the rare case where
      // the awaitable write never resolved.
      const local = useStore.getState();
      const localActiveById = new Map(local.leads.map((l) => [l.id, l]));
      const localRecycledById = new Map(local.recycledLeads.map((l) => [l.id, l]));
      const replayDeletes: Lead[] = [];
      const replayRestores: Lead[] = [];

      const newer = (a?: string | null, b?: string | null) =>
        (a ?? "") > (b ?? "");

      // Server says active, local says recycled → if local is newer, the user
      // soft-deleted it locally but the write was lost. Re-recycle it.
      serverActive = serverActive.filter((srv) => {
        const lcl = localRecycledById.get(srv.id);
        if (lcl && lcl.deleted_at && newer(lcl.updated_at, srv.updated_at)) {
          replayDeletes.push(lcl);
          serverRecycled = [lcl, ...serverRecycled.filter((r) => r.id !== srv.id)];
          return false;
        }
        return true;
      });

      // Server says recycled, local says active → if local is newer, the user
      // restored it locally but the write was lost. Re-restore it.
      serverRecycled = serverRecycled.filter((srv) => {
        const lcl = localActiveById.get(srv.id);
        if (lcl && !lcl.deleted_at && newer(lcl.updated_at, srv.updated_at)) {
          replayRestores.push(lcl);
          serverActive = [lcl, ...serverActive.filter((a) => a.id !== srv.id)];
          return false;
        }
        return true;
      });

      hydrate({
        leads: serverActive,
        recycledLeads: serverRecycled,
        history: (histRes.data as any[])?.map(coerceHistory) ?? [],
        projects: (projRes.data as any[])?.map(coerceProject) ?? [],
        tasks: (taskRes.data as any[])?.map(coerceTask) ?? [],
        reminders: (remRes.data as any[])?.map(coerceReminder) ?? [],
      });

      // Fire-and-forget the replays. Errors land in console; the local state
      // is already correct so the user isn't blocked.
      if (replayDeletes.length > 0) {
        // eslint-disable-next-line no-console
        console.info(`[supabase-sync] replaying ${replayDeletes.length} lost soft-delete(s)`);
        persistLeadsBulkAwait(replayDeletes).catch((e) =>
          console.warn("[supabase-sync] replay soft-delete failed:", e),
        );
      }
      if (replayRestores.length > 0) {
        // eslint-disable-next-line no-console
        console.info(`[supabase-sync] replaying ${replayRestores.length} lost restore(s)`);
        persistLeadsBulkAwait(replayRestores).catch((e) =>
          console.warn("[supabase-sync] replay restore failed:", e),
        );
      }
      // Replace the demo users array with real org members.
      const orgUsers = (profilesRes.data as any[])?.map(coerceProfile);
      if (orgUsers && orgUsers.length > 0) {
        useStore.setState({ users: orgUsers });
      }
      // Merge org settings — keep client defaults for any unset jsonb cols.
      if (settingsRes.data) {
        useStore.setState((s) => ({ settings: { ...s.settings, ...coerceSettings(settingsRes.data) } }));
      }
      // Seed notifications into store.notifications (not part of hydrate() shape).
      const notifs = (notifRes.data as any[])?.map(coerceNotification) ?? [];
      if (notifs.length) {
        notifs.forEach((n) => applyRealtime("notifications", "UPDATE", n));
      }
      // Seed messages, update_requests, activity (also not in hydrate() shape).
      useStore.setState({
        messages: (msgRes.data as any[])?.map(coerceMessage) ?? [],
        updateRequests: (urRes.data as any[])?.map(coerceUpdateRequest) ?? [],
        activity: (activityRes.data as any[])?.map(coerceActivity) ?? [],
      });

      // 2. Realtime — keep store fresh on every change.
      const tables = [
        "leads", "lead_history", "projects", "tasks", "reminders",
        "notifications", "profiles", "org_settings",
        "messages", "update_requests", "activity_events",
      ];
      for (const table of tables) {
        const ch = supa
          .channel(`sync:${table}`)
          .on(
            "postgres_changes" as any,
            { event: "*", schema: "public", table },
            (payload: any) => {
              const row = payload.new ?? payload.old;
              // If this event is the echo of a write we just sent, the local
              // store is already up-to-date — skip the redundant apply to
              // avoid an extra render. Events from OTHER clients aren't in the
              // inflight set, so they fall through and apply normally.
              if (row?.id && consumeLocalEcho(row.id)) return;
              applyRealtime(table, payload.eventType, row);
            },
          )
          .subscribe();
        channels.push(ch);
      }
    })();

    return () => {
      cancelled = true;
      const supa = createSupabaseBrowserClient();
      channels.forEach((ch) => { try { supa.removeChannel(ch); } catch {} });
      setSyncContext(null, null);
    };
  }, [hydrate, applyRealtime]);

  return null;
}

// ===== Coercers: Supabase row → local store type =====

function coerceLead(row: any) {
  return {
    id: row.id, org_id: row.org_id, owner_id: row.owner_id,
    name: row.name, company: row.company, title: row.title,
    email: row.email, phone: row.phone, phone_normalized: row.phone_normalized,
    additional_phones: Array.isArray(row.additional_phones) ? row.additional_phones : [],
    city: row.city, state: row.state, country: row.country, timezone: row.timezone,
    industry: row.industry, service_interest: row.service_interest, source: row.source,
    tags: row.tags ?? [],
    status: row.status ?? "New", temperature: row.temperature ?? "Warm",
    pipeline: row.pipeline ?? "New",
    score: row.score ?? 0, attempts: row.attempts ?? 0,
    budget: row.budget, decision_maker: row.decision_maker ?? false,
    next_callback_at: row.next_callback_at, last_contact_at: row.last_contact_at,
    notes: row.notes,
    scenario: row.scenario ?? null,
    priority: row.priority ?? "normal",
    next_attempt_at: row.next_attempt_at ?? null,
    sandboxed: row.sandboxed ?? false,
    not_interested_reason: row.not_interested_reason ?? null,
    service_category: row.service_category ?? null,
    sandbox_reason: row.sandbox_reason ?? null,
    deleted_reason: row.deleted_reason ?? null,
    deleted_at: row.deleted_at ?? null,
    deleted_by: row.deleted_by ?? null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

function coerceHistory(row: any) {
  return {
    id: row.id, lead_id: row.lead_id, org_id: row.org_id,
    by_user: row.by_user, type: row.type, disposition: row.disposition,
    note: row.note, meta: row.meta ?? {}, created_at: row.created_at,
  };
}

function coerceProject(row: any) {
  return {
    id: row.id, org_id: row.org_id, lead_id: row.lead_id, owner_id: row.owner_id,
    name: row.name, stage: row.stage ?? "Discovery", value: row.value,
    start_date: row.start_date, due_date: row.due_date, notes: row.notes,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

function coerceTask(row: any) {
  return {
    id: row.id, org_id: row.org_id, user_id: row.user_id, assigned_by: null,
    title: row.title, description: row.description, due_at: row.due_at,
    priority: row.priority ?? "medium",
    lead_id: row.lead_id, project_id: row.project_id,
    done: row.done ?? false, created_at: row.created_at,
  };
}

function coerceReminder(row: any) {
  return {
    id: row.id, org_id: row.org_id, user_id: row.user_id, created_by: null,
    message: row.message, fires_at: row.fires_at,
    lead_id: row.lead_id, project_id: null,
    done: row.done ?? false, created_at: row.created_at,
  };
}

function coerceNotification(row: any) {
  return {
    id: row.id, org_id: row.org_id, user_id: row.user_id,
    kind: (row.kind ?? "system") as any,
    title: row.title, body: row.body,
    link: row.link, read_at: row.read_at,
    created_at: row.created_at ?? new Date().toISOString(),
  };
}

// avatar_color is a UI-only field — profiles doesn't store it. Derive it
// deterministically from the id so the same user gets the same chip color
// across reloads.
const AVATAR_PALETTE = [
  "#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444",
  "#8b5cf6", "#14b8a6", "#f43f5e", "#84cc16", "#06b6d4",
];
function colorForId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function coerceProfile(row: any) {
  return {
    id: row.id,
    org_id: row.org_id ?? "",
    full_name: row.full_name ?? row.email ?? "Unnamed",
    email: row.email ?? "",
    avatar_color: colorForId(row.id),
    role: (row.role ?? "agent") as any,
    active: row.active ?? true,
    created_at: row.created_at ?? new Date().toISOString(),
  };
}

export function coerceMessage(row: any) {
  return {
    id: row.id,
    org_id: row.org_id,
    from_user: row.from_user,
    to_user: row.to_user,
    body: row.body,
    lead_id: row.lead_id ?? null,
    project_id: row.project_id ?? null,
    read_at: row.read_at ?? null,
    created_at: row.created_at ?? new Date().toISOString(),
  };
}

export function coerceUpdateRequest(row: any) {
  return {
    id: row.id,
    org_id: row.org_id,
    requester_id: row.requester_id,
    agent_id: row.agent_id,
    lead_id: row.lead_id ?? null,
    project_id: row.project_id ?? null,
    question: row.question,
    reply: row.reply ?? null,
    status: row.status ?? "pending",
    due_at: row.due_at ?? null,
    answered_at: row.answered_at ?? null,
    created_at: row.created_at ?? new Date().toISOString(),
  };
}

export function coerceActivity(row: any) {
  return {
    id: row.id,
    org_id: row.org_id,
    actor_id: row.actor_id ?? null,
    kind: row.kind,
    target_table: row.target_table ?? null,
    target_id: row.target_id ?? null,
    payload: row.payload ?? {},
    created_at: row.created_at ?? new Date().toISOString(),
  };
}

export function coerceSettings(row: any) {
  // Returns a partial OrgSettings; the caller merges this into the existing
  // settings object so unset jsonb columns don't blow away client defaults.
  const out: any = {
    org_id: row.org_id,
    call_window_start: row.call_window_start,
    call_window_end: row.call_window_end,
    boost_tue_thu: row.boost_tue_thu,
    revival_attempts: row.revival_attempts,
    old_days: row.old_days,
    sla_hours: row.sla_hours ?? 48,
  };
  if (row.scoring)         out.scoring = row.scoring;
  if (row.branding)        out.branding = row.branding;
  if (row.dispositions)    out.dispositions = row.dispositions;
  if (row.pipeline_stages) out.pipeline_stages = row.pipeline_stages;
  return out;
}
