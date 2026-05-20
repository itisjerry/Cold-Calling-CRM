"use client";
import * as React from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useStore } from "@/lib/store";
import { setSyncContext, markReceivedFromRealtime } from "@/lib/supabase-sync-bridge";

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
      const [leadsRes, histRes, projRes, taskRes, remRes, notifRes] = await Promise.all([
        supa.from("leads").select("*").order("created_at", { ascending: false }).limit(2000),
        supa.from("lead_history").select("*").order("created_at", { ascending: false }).limit(2000),
        supa.from("projects").select("*").order("created_at", { ascending: false }).limit(500),
        supa.from("tasks").select("*").order("created_at", { ascending: false }).limit(500),
        supa.from("reminders").select("*").order("fires_at", { ascending: true }).limit(500),
        supa.from("notifications").select("*").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(200),
      ]);
      if (cancelled) return;

      hydrate({
        leads: (leadsRes.data as any[])?.map(coerceLead) ?? [],
        history: (histRes.data as any[])?.map(coerceHistory) ?? [],
        projects: (projRes.data as any[])?.map(coerceProject) ?? [],
        tasks: (taskRes.data as any[])?.map(coerceTask) ?? [],
        reminders: (remRes.data as any[])?.map(coerceReminder) ?? [],
      });
      // Seed notifications into store.notifications (not part of hydrate() shape).
      const notifs = (notifRes.data as any[])?.map(coerceNotification) ?? [];
      if (notifs.length) {
        notifs.forEach((n) => applyRealtime("notifications", "UPDATE", n));
      }

      // 2. Realtime — keep store fresh on every change.
      const tables = ["leads", "lead_history", "projects", "tasks", "reminders", "notifications"];
      for (const table of tables) {
        const ch = supa
          .channel(`sync:${table}`)
          .on(
            "postgres_changes" as any,
            { event: "*", schema: "public", table },
            (payload: any) => {
              const row = payload.new ?? payload.old;
              if (row?.id) markReceivedFromRealtime(row.id);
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
