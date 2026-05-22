"use client";
// In-browser data store with Supabase passthrough.
// If Supabase env vars are present, queries hit Supabase via the browser client.
// Otherwise we operate in "demo mode" from localStorage so the app is usable instantly.

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import type {
  Lead, LeadHistory, Project, Task, OrgSettings, LeadStatus, LeadTemp, PipelineStage, ProjectStage,
  User, Reminder, UpdateRequest, Notification, ActivityEvent, SavedView, OrgBranding, NotificationKind,
  Message, Disposition,
} from "@/types";
import { DEFAULT_WEIGHTS } from "./scoring";
import { normalizePhone } from "./utils";
import { resolveTimezone } from "./timezones";
import { scheduleNextAttempt } from "./lead-scheduler";
import { SAMPLE_USERS } from "./sample-data";
import {
  persistLead, persistLeadsBulk, persistLeadAwait, persistLeadsBulkAwait,
  persistHistory, persistTask, persistReminder, persistProject,
  persistNotification, persistNotificationsBulk, persistProfile, persistSettings, syncContext,
  persistMessage, persistMessagesBulk, persistUpdateRequest, persistActivity,
} from "./supabase-sync-bridge";

export const isSupabaseConfigured =
  !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

interface StoreState {
  // identity
  currentUserId: string;
  signedIn: boolean;
  users: User[];

  // core entities
  leads: Lead[];
  /** Soft-deleted leads. Hidden from every normal view but kept in memory so
   *  the Recycle Bin page can render them and so dedupe lookups still see them. */
  recycledLeads: Lead[];
  history: LeadHistory[];
  projects: Project[];
  tasks: Task[];
  reminders: Reminder[];
  updateRequests: UpdateRequest[];
  notifications: Notification[];
  activity: ActivityEvent[];
  savedViews: SavedView[];
  messages: Message[];

  settings: OrgSettings;
  seeded: boolean;

  // identity actions
  setCurrentUser: (id: string) => void;
  signIn: (id: string) => void;
  signOut: () => void;
  /** Real invite path. Server creates the auth user + profile row, then
   *  realtime broadcasts the new profile to every connected client. The old
   *  local-only `addUser` stub was removed — an admin clicking the wrong one
   *  would have created a ghost user that couldn't sign in. */
  inviteUser: (u: { full_name: string; email: string; role: "admin" | "agent" }) => Promise<{ ok: true; user: User } | { ok: false; error: string }>;
  updateUser: (id: string, patch: Partial<User>) => void;
  deactivateUser: (id: string) => void;

  loadSampleData: () => void;
  wipe: () => void;

  // Supabase sync
  hydrateFromSupabase: (data: {
    leads?: Lead[]; recycledLeads?: Lead[]; history?: LeadHistory[]; projects?: Project[];
    tasks?: Task[]; reminders?: Reminder[];
  }) => void;
  applyRealtime: (table: string, event: "INSERT" | "UPDATE" | "DELETE", row: any) => void;

  // leads
  addLead: (lead: Partial<Lead>) => Lead;
  addLeadsBulk: (leads: Partial<Lead>[]) => number;
  updateLead: (id: string, patch: Partial<Lead>) => void;
  /** Soft-delete: marks deleted_at and moves the lead to recycledLeads. The
   *  reason is shown in the Recycle Bin so admins can filter by why a lead
   *  was thrown out. RESOLVES only after Supabase confirms — if the write
   *  fails the optimistic local move is rolled back and the Promise rejects.
   *  This is what prevents the "lead came back from Recycle Bin after a
   *  refresh" bug — the UI awaits this and so the user literally can't
   *  refresh mid-write. */
  deleteLead: (id: string, reason?: string) => Promise<void>;
  bulkUpdate: (ids: string[], patch: Partial<Lead>) => void;
  /** Soft-delete a batch of leads with a shared reason. Awaitable + rollback,
   *  see deleteLead. */
  bulkDelete: (ids: string[], reason?: string) => Promise<void>;
  /** Move a lead out of the recycle bin back to the active leads list.
   *  Awaitable + rollback, see deleteLead. */
  restoreLead: (id: string) => Promise<void>;
  /** Restore many recycled leads at once. Awaitable + rollback, see deleteLead. */
  restoreLeadsBulk: (ids: string[]) => Promise<void>;
  assignLead: (leadId: string, agentId: string, note?: string) => void;
  assignLeadsBulk: (leadIds: string[], agentId: string) => void;
  roundRobinAssign: (leadIds: string[], agentIds: string[]) => void;

  // history
  addHistory: (entry: Partial<LeadHistory> & { lead_id: string }) => void;

  // lifecycle (algorithm-driven)
  logCallAttempt: (input: {
    lead_id: string;
    disposition: Disposition;
    note?: string | null;
    behavior_note?: string | null;
    callback_at?: string | null;
    new_temperature?: LeadTemp | null;
    not_interested_reason?: string | null;
  }) => { next_attempt_at: string | null; rationale: string; sandboxed: boolean };
  markNotInterested: (lead_id: string, reason: string) => void;
  restoreFromSandbox: (lead_id: string) => void;
  sendToSandbox: (lead_id: string, reason?: string) => void;

  // projects
  addProject: (p: Partial<Project>) => Project;
  updateProject: (id: string, patch: Partial<Project>) => void;
  deleteProject: (id: string) => void;

  // tasks
  addTask: (t: Partial<Task>) => Task;
  updateTask: (id: string, patch: Partial<Task>) => void;
  deleteTask: (id: string) => void;
  assignTask: (taskId: string, agentId: string) => void;

  // reminders
  addReminder: (r: Partial<Reminder> & { user_id: string; message: string; fires_at: string }) => Reminder;
  updateReminder: (id: string, patch: Partial<Reminder>) => void;
  deleteReminder: (id: string) => void;

  // update requests
  createUpdateRequest: (r: Partial<UpdateRequest> & { agent_id: string; question: string }) => UpdateRequest;
  replyUpdateRequest: (id: string, reply: string) => void;
  acknowledgeUpdateRequest: (id: string) => void;

  // notifications
  pushNotification: (n: Partial<Notification> & { user_id: string; kind: NotificationKind; title: string }) => Notification;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: (userId: string) => void;
  clearNotification: (id: string) => void;

  // activity feed
  logActivity: (e: Partial<ActivityEvent> & { kind: string }) => void;

  // saved views — REMOVED. Was local-only with no `saved_views` table and
  // no UI consumer. Bring back as a real feature with a table + RLS if needed.

  // messages (chat between admin <-> agent, optionally tagged to a lead/project)
  sendMessage: (m: { to_user: string; body: string; lead_id?: string | null; project_id?: string | null }) => Message;
  markMessageRead: (id: string) => void;
  markThreadRead: (otherUserId: string) => void;

  // settings
  updateSettings: (patch: Partial<OrgSettings>) => void;
  updateBranding: (patch: Partial<OrgBranding>) => void;
}

const DEFAULT_BRANDING: OrgBranding = {
  org_name: "Pixel Architecture",
  primary_color: "#4f46e5",
  accent_color: "#0ea5e9",
  ink_color: "#0f172a",
  footer_text: "Pixel Architecture — Confidential",
  signature_name: "Yahya Malik",
  signature_title: "Founder",
};

const DEFAULT_DISPOSITIONS = [
  "Answered", "Voicemail", "No Answer", "Busy",
  "Callback Requested", "Qualified", "Send Info", "Not Interested", "Wrong Number",
];

const DEFAULT_PIPELINE_STAGES = ["New", "Contacted", "Qualified", "Proposal", "Won", "Lost"];

const DEFAULT_SETTINGS: OrgSettings = {
  org_id: "demo",
  call_window_start: 9,
  call_window_end: 18,
  boost_tue_thu: true,
  revival_attempts: 6,
  old_days: 30,
  scoring: DEFAULT_WEIGHTS,
  branding: DEFAULT_BRANDING,
  dispositions: DEFAULT_DISPOSITIONS,
  pipeline_stages: DEFAULT_PIPELINE_STAGES,
};

function uid(prefix = "") {
  return `${prefix}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

// Real UUID for anything that round-trips to Supabase. Fall back to uid() in
// non-browser contexts (e.g. SSR test runs).
function realUuid(): string {
  if (typeof crypto !== "undefined" && typeof (crypto as any).randomUUID === "function") {
    return (crypto as any).randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}-${Math.random().toString(16).slice(2, 10)}`;
}

function nowIso() { return new Date().toISOString(); }

export const useStore = create<StoreState>()(
  persist(
    (set, get) => ({
      currentUserId: "user-admin",
      signedIn: false,
      users: SAMPLE_USERS,

      leads: [],
      recycledLeads: [],
      history: [],
      projects: [],
      tasks: [],
      reminders: [],
      updateRequests: [],
      notifications: [],
      activity: [],
      savedViews: [],
      messages: [],

      settings: DEFAULT_SETTINGS,
      seeded: false,

      setCurrentUser: (id) => set({ currentUserId: id }),
      signIn: (id) => {
        // Auto-seed the workspace on first sign-in so the app feels alive.
        if (!get().seeded) get().loadSampleData();
        set({ currentUserId: id, signedIn: true });
      },
      signOut: () => set({ signedIn: false }),

      inviteUser: async ({ full_name, email, role }) => {
        try {
          const res = await fetch("/api/users/invite", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ full_name, email, role }),
          });
          const body = await res.json();
          if (!res.ok || !body?.ok) {
            return { ok: false as const, error: body?.error || `HTTP ${res.status}` };
          }
          // Insert optimistically; realtime echo will reconcile if anything
          // differs (e.g. server-generated created_at).
          const user: User = {
            id: body.user.id,
            org_id: body.user.org_id,
            full_name: body.user.full_name,
            email: body.user.email,
            avatar_color: randomColor(),
            role: body.user.role,
            active: body.user.active ?? true,
            created_at: body.user.created_at,
          };
          set({ users: [...get().users.filter((u) => u.id !== user.id), user] });
          return { ok: true as const, user };
        } catch (err: any) {
          return { ok: false as const, error: err?.message || "Network error" };
        }
      },

      updateUser: (id, patch) => {
        const next = get().users.map((u) => (u.id === id ? { ...u, ...patch } : u));
        set({ users: next });
        const updated = next.find((u) => u.id === id);
        if (updated) persistProfile(updated);
      },

      deactivateUser: (id) => {
        const next = get().users.map((u) => (u.id === id ? { ...u, active: false } : u));
        set({ users: next });
        const updated = next.find((u) => u.id === id);
        if (updated) persistProfile(updated);
      },

      loadSampleData: () => {
        // Real-data mode: no dummy seeds. We just mark the workspace as seeded so
        // signIn() doesn't re-run this every login. Leads, tasks, etc. come from
        // Supabase (or CSV import) at runtime.
        set({
          leads: [],
          recycledLeads: [],
          history: [],
          projects: [],
          tasks: [],
          reminders: [],
          updateRequests: [],
          notifications: [],
          activity: [],
          messages: [],
          seeded: true,
        });
      },

      wipe: () =>
        set({
          leads: [], recycledLeads: [], history: [], projects: [], tasks: [],
          reminders: [], updateRequests: [], notifications: [], activity: [],
          seeded: false,
        }),

      hydrateFromSupabase: (data) => {
        set({
          leads:         data.leads         ?? [],
          recycledLeads: data.recycledLeads ?? [],
          history:       data.history       ?? [],
          projects:      data.projects      ?? [],
          tasks:         data.tasks         ?? [],
          reminders:     data.reminders     ?? [],
          seeded: true,
        });
      },

      applyRealtime: (table, event, row) => {
        const remove = <T extends { id: string }>(arr: T[]) => arr.filter((x) => x.id !== row.id);
        const upsert = <T extends { id: string }>(arr: T[], next: T) => {
          const i = arr.findIndex((x) => x.id === next.id);
          if (i === -1) return [next, ...arr];
          const copy = arr.slice(); copy[i] = next; return copy;
        };

        if (event === "DELETE") {
          // Hard DB delete shouldn't happen for leads anymore (soft delete only),
          // but if it does we drop the row from both buckets defensively.
          if (table === "leads") {
            set({ leads: remove(get().leads), recycledLeads: remove(get().recycledLeads) });
          }
          else if (table === "lead_history") set({ history:   remove(get().history) });
          else if (table === "projects")     set({ projects:  remove(get().projects) });
          else if (table === "tasks")        set({ tasks:     remove(get().tasks) });
          else if (table === "reminders")    set({ reminders: remove(get().reminders) });
          return;
        }

        // INSERT / UPDATE — coerce Supabase row → local store shape
        if (table === "leads") {
          const mapped: Lead = {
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
            priority: (row.priority ?? "normal") as any,
            next_attempt_at: row.next_attempt_at ?? null,
            sandboxed: row.sandboxed ?? false,
            not_interested_reason: row.not_interested_reason ?? null,
            service_category: row.service_category ?? null,
            sandbox_reason: row.sandbox_reason ?? null,
            deleted_reason: row.deleted_reason ?? null,
            deleted_at: row.deleted_at ?? null,
            deleted_by: row.deleted_by ?? null,
            created_at: row.created_at ?? nowIso(),
            updated_at: row.updated_at ?? nowIso(),
          };
          // Route the row to the right bucket. A soft-delete arrives as an
          // UPDATE with deleted_at set — we must move it out of `leads` and
          // into `recycledLeads`. A restore is the reverse.
          if (mapped.deleted_at) {
            set({
              leads: remove(get().leads),
              recycledLeads: upsert(get().recycledLeads, mapped),
            });
          } else {
            set({
              leads: upsert(get().leads, mapped),
              recycledLeads: remove(get().recycledLeads),
            });
          }
        } else if (table === "lead_history") {
          const mapped: LeadHistory = {
            id: row.id, lead_id: row.lead_id, org_id: row.org_id,
            by_user: row.by_user, type: row.type, disposition: row.disposition,
            note: row.note, meta: row.meta ?? {}, created_at: row.created_at ?? nowIso(),
          };
          set({ history: upsert(get().history, mapped) });
        } else if (table === "projects") {
          const mapped: Project = {
            id: row.id, org_id: row.org_id, lead_id: row.lead_id, owner_id: row.owner_id,
            name: row.name, stage: row.stage ?? "Discovery", value: row.value,
            start_date: row.start_date, due_date: row.due_date, notes: row.notes,
            created_at: row.created_at ?? nowIso(), updated_at: row.updated_at ?? nowIso(),
          };
          set({ projects: upsert(get().projects, mapped) });
        } else if (table === "tasks") {
          const mapped: Task = {
            id: row.id, org_id: row.org_id, user_id: row.user_id, assigned_by: null,
            title: row.title, description: row.description, due_at: row.due_at,
            priority: row.priority ?? "medium",
            lead_id: row.lead_id, project_id: row.project_id,
            done: row.done ?? false, created_at: row.created_at ?? nowIso(),
          };
          set({ tasks: upsert(get().tasks, mapped) });
        } else if (table === "reminders") {
          const mapped: Reminder = {
            id: row.id, org_id: row.org_id, user_id: row.user_id, created_by: null,
            message: row.message, fires_at: row.fires_at,
            lead_id: row.lead_id, project_id: null,
            done: row.done ?? false, created_at: row.created_at ?? nowIso(),
          };
          set({ reminders: upsert(get().reminders, mapped) });
        } else if (table === "notifications") {
          const mapped: Notification = {
            id: row.id, org_id: row.org_id, user_id: row.user_id,
            kind: (row.kind ?? "system") as NotificationKind,
            title: row.title, body: row.body ?? null,
            link: row.link ?? null, read_at: row.read_at ?? null,
            created_at: row.created_at ?? nowIso(),
          };
          set({ notifications: upsert(get().notifications, mapped) });
        } else if (table === "profiles") {
          // Profile rows arrive when an admin renames/role-changes/deactivates
          // a user, or when a brand-new agent gets invited. We merge by id —
          // avatar_color is UI-derived so we preserve any existing value.
          const existing = get().users.find((u) => u.id === row.id);
          const mapped: User = {
            id: row.id,
            org_id: row.org_id ?? existing?.org_id ?? "",
            full_name: row.full_name ?? existing?.full_name ?? "Unnamed",
            email: row.email ?? existing?.email ?? "",
            avatar_color: existing?.avatar_color ?? "#6366f1",
            role: (row.role ?? existing?.role ?? "agent") as any,
            active: row.active ?? existing?.active ?? true,
            created_at: row.created_at ?? existing?.created_at ?? nowIso(),
          };
          set({ users: upsert(get().users, mapped) });
        } else if (table === "messages") {
          const mapped: Message = {
            id: row.id, org_id: row.org_id,
            from_user: row.from_user, to_user: row.to_user,
            body: row.body,
            lead_id: row.lead_id ?? null, project_id: row.project_id ?? null,
            read_at: row.read_at ?? null,
            created_at: row.created_at ?? nowIso(),
          };
          set({ messages: upsert(get().messages, mapped) });
        } else if (table === "update_requests") {
          const mapped: UpdateRequest = {
            id: row.id, org_id: row.org_id,
            requester_id: row.requester_id, agent_id: row.agent_id,
            lead_id: row.lead_id ?? null, project_id: row.project_id ?? null,
            question: row.question, reply: row.reply ?? null,
            status: row.status ?? "pending",
            due_at: row.due_at ?? null, answered_at: row.answered_at ?? null,
            created_at: row.created_at ?? nowIso(),
          };
          set({ updateRequests: upsert(get().updateRequests, mapped) });
        } else if (table === "activity_events") {
          const mapped: ActivityEvent = {
            id: row.id, org_id: row.org_id, actor_id: row.actor_id ?? null,
            kind: row.kind,
            target_table: row.target_table ?? null,
            target_id: row.target_id ?? null,
            payload: row.payload ?? {},
            created_at: row.created_at ?? nowIso(),
          };
          // Cap at 500 to keep memory bounded.
          const next = upsert(get().activity, mapped).slice(0, 500);
          set({ activity: next });
        } else if (table === "org_settings") {
          // Settings is a single row keyed by org_id — merge the incoming
          // patch over the existing client state so jsonb cols that arrive
          // null don't trash whatever the UI was showing.
          set((s) => {
            const merged = { ...s.settings };
            if (row.call_window_start != null) merged.call_window_start = row.call_window_start;
            if (row.call_window_end   != null) merged.call_window_end   = row.call_window_end;
            if (row.boost_tue_thu     != null) merged.boost_tue_thu     = row.boost_tue_thu;
            if (row.revival_attempts  != null) merged.revival_attempts  = row.revival_attempts;
            if (row.old_days          != null) merged.old_days          = row.old_days;
            if (row.sla_hours         != null) merged.sla_hours         = row.sla_hours;
            if (row.scoring)         merged.scoring         = row.scoring;
            if (row.branding)        merged.branding        = row.branding;
            if (row.dispositions)    merged.dispositions    = row.dispositions;
            if (row.pipeline_stages) merged.pipeline_stages = row.pipeline_stages;
            return { settings: merged };
          });
        }
      },

      addLead: (lead) => {
        const newLead: Lead = {
          id: realUuid(),
          org_id: "demo",
          owner_id: lead.owner_id ?? null,
          name: lead.name || "Unnamed",
          company: lead.company ?? null,
          title: lead.title ?? null,
          email: lead.email ?? null,
          phone: lead.phone ?? null,
          phone_normalized: lead.phone ? normalizePhone(lead.phone) : null,
          additional_phones: lead.additional_phones ?? [],
          city: lead.city ?? null,
          state: lead.state ?? null,
          country: lead.country ?? null,
          timezone: lead.timezone ?? resolveTimezone(lead.city, lead.state, lead.country),
          industry: lead.industry ?? null,
          service_interest: lead.service_interest ?? null,
          source: lead.source ?? null,
          tags: lead.tags ?? [],
          status: (lead.status as LeadStatus) ?? "New",
          temperature: (lead.temperature as LeadTemp) ?? "Warm",
          pipeline: (lead.pipeline as PipelineStage) ?? "New",
          score: 0,
          attempts: lead.attempts ?? 0,
          budget: lead.budget ?? null,
          decision_maker: lead.decision_maker ?? false,
          next_callback_at: lead.next_callback_at ?? null,
          last_contact_at: lead.last_contact_at ?? null,
          notes: lead.notes ?? null,
          scenario: lead.scenario ?? null,
          priority: (lead.priority as any) ?? "normal",
          next_attempt_at: lead.next_attempt_at ?? null,
          sandboxed: lead.sandboxed ?? false,
          not_interested_reason: lead.not_interested_reason ?? null,
          service_category: lead.service_category ?? null,
          sandbox_reason: lead.sandbox_reason ?? null,
          deleted_reason: lead.deleted_reason ?? null,
          deleted_at: null,
          deleted_by: null,
          created_at: lead.created_at ?? nowIso(),
          updated_at: nowIso(),
        };
        set({ leads: [newLead, ...get().leads] });
        persistLead(newLead);
        get().logActivity({ kind: "lead_created", target_table: "leads", target_id: newLead.id, payload: { name: newLead.name } });
        return newLead;
      },

      addLeadsBulk: (leads) => {
        const created = leads.map((l) => {
          const lead = { ...l };
          return {
            id: realUuid(),
            org_id: "demo",
            owner_id: lead.owner_id ?? null,
            name: lead.name || "Unnamed",
            company: lead.company ?? null,
            title: lead.title ?? null,
            email: lead.email ?? null,
            phone: lead.phone ?? null,
            phone_normalized: lead.phone ? normalizePhone(lead.phone) : null,
            additional_phones: lead.additional_phones ?? [],
            city: lead.city ?? null,
            state: lead.state ?? null,
            country: lead.country ?? null,
            timezone: lead.timezone ?? resolveTimezone(lead.city, lead.state, lead.country),
            industry: lead.industry ?? null,
            service_interest: lead.service_interest ?? null,
            source: lead.source ?? null,
            tags: lead.tags ?? [],
            status: (lead.status as LeadStatus) ?? "New",
            temperature: (lead.temperature as LeadTemp) ?? "Warm",
            pipeline: (lead.pipeline as PipelineStage) ?? "New",
            score: 0,
            attempts: 0,
            budget: lead.budget ?? null,
            decision_maker: lead.decision_maker ?? false,
            next_callback_at: null,
            last_contact_at: null,
            notes: lead.notes ?? null,
            scenario: lead.scenario ?? null,
            priority: (lead.priority as any) ?? "normal",
            next_attempt_at: null,
            sandboxed: false,
            not_interested_reason: null,
            service_category: lead.service_category ?? null,
            sandbox_reason: null,
            deleted_reason: null,
            deleted_at: null,
            deleted_by: null,
            created_at: nowIso(),
            updated_at: nowIso(),
          } as Lead;
        });
        set({ leads: [...created, ...get().leads] });
        persistLeadsBulk(created);
        get().logActivity({ kind: "leads_imported", payload: { count: created.length } });
        return created.length;
      },

      updateLead: (id, patch) => {
        const next = get().leads.map((l) => (l.id === id ? { ...l, ...patch, updated_at: nowIso() } : l));
        set({ leads: next });
        const updated = next.find((l) => l.id === id);
        if (updated) persistLead(updated);
      },

      deleteLead: async (id, reason) => {
        const victim = get().leads.find((l) => l.id === id);
        if (!victim) return;
        // Soft-delete: keep the lead in the DB (and in memory under recycledLeads)
        // so future imports can still detect it as a duplicate.
        const recycled: Lead = {
          ...victim,
          deleted_at: nowIso(),
          deleted_by: get().currentUserId || null,
          deleted_reason: reason?.trim() || victim.deleted_reason || null,
          updated_at: nowIso(),
        };
        // Optimistic local move.
        set({
          leads: get().leads.filter((l) => l.id !== id),
          recycledLeads: [recycled, ...get().recycledLeads.filter((l) => l.id !== id)],
        });
        // Await Supabase confirmation. If the write fails, ROLL BACK so the
        // user isn't shown a "moved to Recycle Bin" toast for a lead that
        // never actually got soft-deleted. Without this rollback a refresh
        // would silently restore the lead — the exact bug we're fixing.
        try {
          await persistLeadAwait(recycled);
        } catch (err) {
          set({
            leads: [victim, ...get().leads.filter((l) => l.id !== id)],
            recycledLeads: get().recycledLeads.filter((l) => l.id !== id),
          });
          throw err;
        }
        get().addHistory({
          lead_id: id,
          type: "status",
          disposition: null,
          note: `Moved to Recycle Bin${reason ? ` — ${reason}` : ""}`,
        });
        get().logActivity({ kind: "lead_recycled", target_table: "leads", target_id: id, payload: { name: victim.name, reason: reason ?? null } });
      },

      bulkUpdate: (ids, patch) => {
        const set2 = new Set(ids);
        const next = get().leads.map((l) => (set2.has(l.id) ? { ...l, ...patch, updated_at: nowIso() } : l));
        set({ leads: next });
        next.filter((l) => set2.has(l.id)).forEach((l) => persistLead(l));
      },
      bulkDelete: async (ids, reason) => {
        const set2 = new Set(ids);
        const victims = get().leads.filter((l) => set2.has(l.id));
        if (victims.length === 0) return;
        const actor = get().currentUserId || null;
        const stamp = nowIso();
        const trimmed = reason?.trim() || null;
        const recycled = victims.map((v) => ({
          ...v,
          deleted_at: stamp,
          deleted_by: actor,
          deleted_reason: trimmed || v.deleted_reason || null,
          updated_at: stamp,
        }));
        // Optimistic local move.
        set({
          leads: get().leads.filter((l) => !set2.has(l.id)),
          recycledLeads: [...recycled, ...get().recycledLeads.filter((l) => !set2.has(l.id))],
        });
        // Await + rollback. See deleteLead for the why.
        try {
          await persistLeadsBulkAwait(recycled);
        } catch (err) {
          set({
            leads: [...victims, ...get().leads.filter((l) => !set2.has(l.id))],
            recycledLeads: get().recycledLeads.filter((l) => !set2.has(l.id)),
          });
          throw err;
        }
        get().logActivity({ kind: "leads_recycled", payload: { count: recycled.length, reason: trimmed } });
      },

      restoreLead: async (id) => {
        const victim = get().recycledLeads.find((l) => l.id === id);
        if (!victim) return;
        const restored: Lead = { ...victim, deleted_at: null, deleted_by: null, updated_at: nowIso() };
        set({
          recycledLeads: get().recycledLeads.filter((l) => l.id !== id),
          leads: [restored, ...get().leads.filter((l) => l.id !== id)],
        });
        try {
          await persistLeadAwait(restored);
        } catch (err) {
          set({
            leads: get().leads.filter((l) => l.id !== id),
            recycledLeads: [victim, ...get().recycledLeads.filter((l) => l.id !== id)],
          });
          throw err;
        }
        get().logActivity({ kind: "lead_restored", target_table: "leads", target_id: id, payload: { name: victim.name } });
      },

      restoreLeadsBulk: async (ids) => {
        const set2 = new Set(ids);
        const victims = get().recycledLeads.filter((l) => set2.has(l.id));
        if (victims.length === 0) return;
        const stamp = nowIso();
        const restored = victims.map((v) => ({ ...v, deleted_at: null, deleted_by: null, updated_at: stamp }));
        set({
          recycledLeads: get().recycledLeads.filter((l) => !set2.has(l.id)),
          leads: [...restored, ...get().leads.filter((l) => !set2.has(l.id))],
        });
        try {
          await persistLeadsBulkAwait(restored);
        } catch (err) {
          set({
            leads: get().leads.filter((l) => !set2.has(l.id)),
            recycledLeads: [...victims, ...get().recycledLeads.filter((l) => !set2.has(l.id))],
          });
          throw err;
        }
        get().logActivity({ kind: "leads_restored", payload: { count: restored.length } });
      },

      assignLead: (leadId, agentId, note) => {
        const actor = get().currentUserId;
        const lead = get().leads.find((l) => l.id === leadId);
        if (!lead) return;
        const nextLeads = get().leads.map((l) =>
          l.id === leadId ? { ...l, owner_id: agentId, updated_at: nowIso() } : l
        );
        const assignHist: LeadHistory = {
          id: realUuid(),
          lead_id: leadId,
          org_id: "demo",
          by_user: actor,
          type: "assign",
          disposition: null,
          note: note ?? `Reassigned to ${agentId}`,
          meta: { from: lead.owner_id, to: agentId },
          created_at: nowIso(),
        };
        set({ leads: nextLeads, history: [assignHist, ...get().history] });
        const updated = nextLeads.find((l) => l.id === leadId);
        if (updated) persistLead(updated);
        persistHistory(assignHist);
        const agent = get().users.find((u) => u.id === agentId);
        get().pushNotification({
          user_id: agentId,
          kind: "lead_assigned",
          title: "New lead assigned to you",
          body: `${lead.name}${lead.company ? ` · ${lead.company}` : ""}${note ? ` — ${note}` : ""}`,
          link: `/leads/${leadId}`,
        });
        get().logActivity({
          kind: "lead_assigned",
          target_table: "leads",
          target_id: leadId,
          payload: { agent_id: agentId, agent_name: agent?.full_name, lead_name: lead.name },
        });
      },

      assignLeadsBulk: (leadIds, agentId) => {
        const actor = get().currentUserId;
        const idSet = new Set(leadIds);
        const nextLeads = get().leads.map((l) =>
          idSet.has(l.id) ? { ...l, owner_id: agentId, updated_at: nowIso() } : l
        );
        set({ leads: nextLeads });
        persistLeadsBulk(nextLeads.filter((l) => idSet.has(l.id)));
        const agent = get().users.find((u) => u.id === agentId);
        get().pushNotification({
          user_id: agentId,
          kind: "lead_assigned",
          title: `${leadIds.length} leads assigned to you`,
          body: `${leadIds.length} new leads added to your queue.`,
          link: `/leads`,
        });
        get().logActivity({
          kind: "leads_assigned_bulk",
          payload: { agent_id: agentId, agent_name: agent?.full_name, count: leadIds.length },
        });
      },

      roundRobinAssign: (leadIds, agentIds) => {
        if (agentIds.length === 0) return;
        const updates: Record<string, string> = {};
        leadIds.forEach((id, i) => {
          updates[id] = agentIds[i % agentIds.length];
        });
        const nextLeads = get().leads.map((l) =>
          updates[l.id] ? { ...l, owner_id: updates[l.id], updated_at: nowIso() } : l
        );
        set({ leads: nextLeads });
        persistLeadsBulk(nextLeads.filter((l) => updates[l.id]));
        // group notifications
        const buckets: Record<string, number> = {};
        Object.values(updates).forEach((aid) => { buckets[aid] = (buckets[aid] ?? 0) + 1; });
        Object.entries(buckets).forEach(([aid, count]) => {
          get().pushNotification({
            user_id: aid,
            kind: "lead_assigned",
            title: `${count} leads assigned to you`,
            body: `Round-robin distribution from admin.`,
            link: `/leads`,
          });
        });
        get().logActivity({
          kind: "leads_round_robin",
          payload: { count: leadIds.length, agents: agentIds.length },
        });
      },

      addHistory: (entry) => {
        const actor = get().currentUserId;
        const h: LeadHistory = {
          id: realUuid(),
          lead_id: entry.lead_id,
          org_id: "demo",
          by_user: entry.by_user ?? actor,
          type: entry.type ?? "call",
          disposition: entry.disposition ?? null,
          note: entry.note ?? null,
          meta: entry.meta ?? {},
          created_at: nowIso(),
        };
        const nextLeads = get().leads.map((l) =>
          l.id === entry.lead_id
            ? {
                ...l,
                attempts: h.type === "call" ? l.attempts + 1 : l.attempts,
                last_contact_at: h.type === "call" ? h.created_at : l.last_contact_at,
                updated_at: nowIso(),
              }
            : l
        );
        set({ history: [h, ...get().history], leads: nextLeads });
        persistHistory(h);
        const updatedLead = nextLeads.find((l) => l.id === entry.lead_id);
        if (updatedLead) persistLead(updatedLead);
        if (h.type === "call") {
          get().logActivity({
            kind: "call_logged",
            target_table: "leads",
            target_id: entry.lead_id,
            payload: { disposition: h.disposition },
          });
        }
      },

      logCallAttempt: (input) => {
        const lead = get().leads.find((l) => l.id === input.lead_id);
        if (!lead) {
          return { next_attempt_at: null, rationale: "Lead not found.", sandboxed: false };
        }
        const result = scheduleNextAttempt(
          lead,
          input.disposition,
          get().history,
          get().settings,
          input.callback_at ?? null,
        );

        // 1) Add the call history entry
        get().addHistory({
          lead_id: input.lead_id,
          type: "call",
          disposition: input.disposition,
          note: input.note ?? null,
          meta: {
            scheduled_next: result.next_attempt_at,
            rationale: result.rationale,
            attempt_number: lead.attempts + 1,
          },
        });

        // 2) Apply lifecycle patch
        const patch: Partial<Lead> = {
          status: result.status,
          next_attempt_at: result.next_attempt_at,
          sandboxed: result.sandboxed,
        };
        // Auto-sandbox = attempts exhausted. Stamp a default reason so the
        // Sandbox view can show "why is this here?" without manual input.
        if (result.sandboxed && !lead.sandboxed) {
          patch.sandbox_reason = lead.sandbox_reason || `Reached max attempts (${lead.attempts + 1} calls, last: ${input.disposition})`;
        }
        if (input.disposition === "Callback Requested" && input.callback_at) {
          patch.next_callback_at = input.callback_at;
        }
        if (input.new_temperature) patch.temperature = input.new_temperature;
        if (input.disposition === "Not Interested") {
          patch.not_interested_reason = input.not_interested_reason ?? input.behavior_note ?? input.note ?? null;
        }
        if (input.behavior_note) {
          const stamp = new Date().toLocaleString();
          const prefix = lead.notes ? `${lead.notes}\n\n` : "";
          patch.notes = `${prefix}[${stamp}] ${input.disposition}: ${input.behavior_note}`;
        }
        // Pipeline branch on first Connected/Qualified
        if (input.disposition === "Qualified") patch.pipeline = "Qualified";
        if (input.disposition === "Answered" && lead.pipeline === "New") patch.pipeline = "Contacted";

        get().updateLead(input.lead_id, patch);

        if (result.sandboxed) {
          get().logActivity({
            kind: "lead_sandboxed",
            target_table: "leads",
            target_id: input.lead_id,
            payload: { attempts: lead.attempts + 1, lead_name: lead.name },
          });
        }

        return {
          next_attempt_at: result.next_attempt_at,
          rationale: result.rationale,
          sandboxed: result.sandboxed,
        };
      },

      markNotInterested: (lead_id, reason) => {
        get().updateLead(lead_id, {
          status: "Not Interested",
          not_interested_reason: reason,
          next_attempt_at: null,
        });
        get().addHistory({
          lead_id,
          type: "status",
          disposition: "Not Interested",
          note: `Marked Not Interested — ${reason}`,
        });
      },

      restoreFromSandbox: (lead_id) => {
        get().updateLead(lead_id, {
          sandboxed: false,
          attempts: 0,
          status: "New",
          next_attempt_at: null,
          sandbox_reason: null,
        });
        get().addHistory({ lead_id, type: "status", disposition: null, note: "Restored from Sandbox — attempts reset to 0." });
      },

      sendToSandbox: (lead_id, reason) => {
        const trimmed = reason?.trim() || null;
        get().updateLead(lead_id, {
          sandboxed: true,
          next_attempt_at: null,
          sandbox_reason: trimmed,
        });
        get().addHistory({
          lead_id,
          type: "status",
          disposition: null,
          note: `Manually moved to Sandbox${trimmed ? ` — ${trimmed}` : ""}`,
        });
      },

      addProject: (p) => {
        const np: Project = {
          id: realUuid(),
          org_id: "demo",
          lead_id: p.lead_id ?? null,
          owner_id: p.owner_id ?? null,
          name: p.name || "Untitled Project",
          stage: (p.stage as ProjectStage) ?? "Discovery",
          value: p.value ?? null,
          start_date: p.start_date ?? new Date().toISOString().slice(0, 10),
          due_date: p.due_date ?? null,
          notes: p.notes ?? null,
          created_at: nowIso(),
          updated_at: nowIso(),
        };
        set({ projects: [np, ...get().projects] });
        persistProject(np);
        get().logActivity({ kind: "project_created", target_table: "projects", target_id: np.id, payload: { name: np.name } });
        return np;
      },
      updateProject: (id, patch) => {
        const next = get().projects.map((p) => (p.id === id ? { ...p, ...patch, updated_at: nowIso() } : p));
        set({ projects: next });
        const updated = next.find((p) => p.id === id);
        if (updated) persistProject(updated);
      },
      deleteProject: (id) => {
        const victim = get().projects.find((p) => p.id === id);
        set({ projects: get().projects.filter((p) => p.id !== id) });
        if (victim) persistProject(victim, "delete");
      },

      addTask: (t) => {
        const actor = get().currentUserId;
        const nt: Task = {
          id: realUuid(),
          org_id: "demo",
          user_id: t.user_id ?? actor,
          assigned_by: t.assigned_by ?? actor,
          title: t.title || "Untitled",
          description: t.description ?? null,
          due_at: t.due_at ?? null,
          priority: t.priority ?? "medium",
          lead_id: t.lead_id ?? null,
          project_id: t.project_id ?? null,
          done: t.done ?? false,
          created_at: nowIso(),
        };
        set({ tasks: [nt, ...get().tasks] });
        persistTask(nt);
        if (nt.user_id && nt.user_id !== actor) {
          get().pushNotification({
            user_id: nt.user_id,
            kind: "task_assigned",
            title: "New task assigned",
            body: nt.title,
            link: `/tasks`,
          });
        }
        get().logActivity({
          kind: "task_created",
          target_table: "tasks",
          target_id: nt.id,
          payload: { title: nt.title, assignee: nt.user_id },
        });
        return nt;
      },
      updateTask: (id, patch) => {
        const next = get().tasks.map((t) => (t.id === id ? { ...t, ...patch } : t));
        set({ tasks: next });
        const updated = next.find((t) => t.id === id);
        if (updated) persistTask(updated);
      },
      deleteTask: (id) => {
        const victim = get().tasks.find((t) => t.id === id);
        set({ tasks: get().tasks.filter((t) => t.id !== id) });
        if (victim) persistTask(victim, "delete");
      },
      assignTask: (taskId, agentId) => {
        const next = get().tasks.map((t) => (t.id === taskId ? { ...t, user_id: agentId } : t));
        set({ tasks: next });
        const task = next.find((t) => t.id === taskId);
        if (task) persistTask(task);
        if (task) {
          get().pushNotification({
            user_id: agentId,
            kind: "task_assigned",
            title: "Task assigned to you",
            body: task.title,
            link: `/tasks`,
          });
        }
      },

      addReminder: (r) => {
        const actor = get().currentUserId;
        const nr: Reminder = {
          id: realUuid(),
          org_id: "demo",
          user_id: r.user_id,
          created_by: r.created_by ?? actor,
          message: r.message,
          fires_at: r.fires_at,
          lead_id: r.lead_id ?? null,
          project_id: r.project_id ?? null,
          done: false,
          created_at: nowIso(),
        };
        set({ reminders: [nr, ...get().reminders] });
        persistReminder(nr);
        if (nr.user_id !== actor) {
          get().pushNotification({
            user_id: nr.user_id,
            kind: "reminder",
            title: "Reminder set for you",
            body: nr.message,
            link: `/reminders`,
          });
        }
        get().logActivity({
          kind: "reminder_set",
          target_table: "reminders",
          target_id: nr.id,
          payload: { for: nr.user_id, fires_at: nr.fires_at },
        });
        return nr;
      },
      updateReminder: (id, patch) => {
        const next = get().reminders.map((r) => (r.id === id ? { ...r, ...patch } : r));
        set({ reminders: next });
        const updated = next.find((r) => r.id === id);
        if (updated) persistReminder(updated);
      },
      deleteReminder: (id) => {
        const victim = get().reminders.find((r) => r.id === id);
        set({ reminders: get().reminders.filter((r) => r.id !== id) });
        if (victim) persistReminder(victim, "delete");
      },

      createUpdateRequest: (r) => {
        const actor = get().currentUserId;
        const ur: UpdateRequest = {
          id: realUuid(),
          org_id: syncContext().orgId ?? "demo",
          requester_id: r.requester_id ?? actor,
          agent_id: r.agent_id,
          lead_id: r.lead_id ?? null,
          project_id: r.project_id ?? null,
          question: r.question,
          reply: null,
          status: "pending",
          due_at: r.due_at ?? null,
          answered_at: null,
          created_at: nowIso(),
        };
        set({ updateRequests: [ur, ...get().updateRequests] });
        persistUpdateRequest(ur);
        get().pushNotification({
          user_id: ur.agent_id,
          kind: "update_request",
          title: "Update requested",
          body: ur.question.slice(0, 120),
          link: `/inbox`,
        });
        get().logActivity({
          kind: "update_requested",
          target_table: "update_requests",
          target_id: ur.id,
          payload: { agent: ur.agent_id, lead: ur.lead_id },
        });
        return ur;
      },
      replyUpdateRequest: (id, reply) => {
        const ur = get().updateRequests.find((r) => r.id === id);
        if (!ur) return;
        const next: UpdateRequest = { ...ur, reply, status: "answered", answered_at: nowIso() };
        set({
          updateRequests: get().updateRequests.map((r) => (r.id === id ? next : r)),
        });
        persistUpdateRequest(next);
        get().pushNotification({
          user_id: ur.requester_id,
          kind: "update_reply",
          title: "Update received",
          body: reply.slice(0, 120),
          link: `/admin/activity`,
        });
        get().logActivity({
          kind: "update_replied",
          target_table: "update_requests",
          target_id: id,
          payload: { agent: ur.agent_id },
        });
      },
      acknowledgeUpdateRequest: (id) => {
        const ur = get().updateRequests.find((r) => r.id === id);
        if (!ur) return;
        const next: UpdateRequest = { ...ur, status: "acknowledged" };
        set({
          updateRequests: get().updateRequests.map((r) => (r.id === id ? next : r)),
        });
        persistUpdateRequest(next);
      },

      pushNotification: (n) => {
        // Use a real UUID so Supabase's uuid column accepts the insert.
        const note: Notification = {
          id: realUuid(),
          user_id: n.user_id,
          org_id: syncContext().orgId ?? "demo",
          kind: n.kind,
          title: n.title,
          body: n.body ?? null,
          link: n.link ?? null,
          read_at: null,
          created_at: nowIso(),
        };
        set({ notifications: [note, ...get().notifications] });
        persistNotification(note);
        return note;
      },
      markNotificationRead: (id) => {
        const next = get().notifications.map((n) =>
          n.id === id ? { ...n, read_at: nowIso() } : n
        );
        set({ notifications: next });
        const updated = next.find((n) => n.id === id);
        if (updated) persistNotification(updated);
      },
      markAllNotificationsRead: (userId) => {
        const stamp = nowIso();
        const next = get().notifications.map((n) =>
          n.user_id === userId && !n.read_at ? { ...n, read_at: stamp } : n
        );
        set({ notifications: next });
        const touched = next.filter((n) => n.user_id === userId && n.read_at === stamp);
        if (touched.length) persistNotificationsBulk(touched);
      },
      clearNotification: (id) => {
        const victim = get().notifications.find((n) => n.id === id);
        set({ notifications: get().notifications.filter((n) => n.id !== id) });
        if (victim) persistNotification(victim, "delete");
      },

      logActivity: (e) => {
        const actor = get().currentUserId;
        const ev: ActivityEvent = {
          id: realUuid(),
          org_id: syncContext().orgId ?? "demo",
          actor_id: e.actor_id ?? actor,
          kind: e.kind,
          target_table: e.target_table ?? null,
          target_id: e.target_id ?? null,
          payload: e.payload ?? {},
          created_at: nowIso(),
        };
        // cap activity log at 500 entries to keep localStorage reasonable
        const trimmed = [ev, ...get().activity].slice(0, 500);
        set({ activity: trimmed });
        persistActivity(ev);
      },

      sendMessage: (m) => {
        const actor = get().currentUserId;
        const msg: Message = {
          id: realUuid(),
          org_id: syncContext().orgId ?? "demo",
          from_user: actor,
          to_user: m.to_user,
          body: m.body,
          lead_id: m.lead_id ?? null,
          project_id: m.project_id ?? null,
          read_at: null,
          created_at: nowIso(),
        };
        set({ messages: [msg, ...get().messages] });
        persistMessage(msg);
        get().pushNotification({
          user_id: m.to_user,
          kind: "system",
          title: "New message",
          body: m.body.slice(0, 120),
          link: `/messages`,
        });
        return msg;
      },
      markMessageRead: (id) => {
        const next = get().messages.map((m) =>
          m.id === id ? { ...m, read_at: nowIso() } : m
        );
        set({ messages: next });
        const updated = next.find((m) => m.id === id);
        if (updated) persistMessage(updated);
      },
      markThreadRead: (otherUserId) => {
        const me = get().currentUserId;
        const stamp = nowIso();
        const next = get().messages.map((m) =>
          m.from_user === otherUserId && m.to_user === me && !m.read_at
            ? { ...m, read_at: stamp }
            : m
        );
        set({ messages: next });
        const touched = next.filter(
          (m) => m.from_user === otherUserId && m.to_user === me && m.read_at === stamp,
        );
        if (touched.length) persistMessagesBulk(touched);
      },

      updateSettings: (patch) => {
        const next = { ...get().settings, ...patch };
        set({ settings: next });
        persistSettings(next);
      },
      updateBranding: (patch) => {
        const next = {
          ...get().settings,
          branding: { ...(get().settings.branding ?? DEFAULT_BRANDING), ...patch },
        };
        set({ settings: next });
        persistSettings(next);
      },
    }),
    {
      name: "helio-crm-store",
      version: 4,
      migrate: (persisted: any, version) => {
        if (!persisted) return persisted;
        // v1 → v2: add lifecycle fields to leads + messages array
        if (version < 2) {
          if (Array.isArray(persisted.leads)) {
            persisted.leads = persisted.leads.map((l: any) => ({
              ...l,
              next_attempt_at: l.next_attempt_at ?? null,
              sandboxed: l.sandboxed ?? false,
              not_interested_reason: l.not_interested_reason ?? null,
            }));
          }
          if (!Array.isArray(persisted.messages)) persisted.messages = [];
        }
        // v2 → v3: introduce signedIn flag (default off — login is required).
        if (version < 3) {
          if (typeof persisted.signedIn !== "boolean") {
            persisted.signedIn = false;
          }
        }
        // v3 → v4: enforce real login. Any returning user must re-enter credentials.
        if (version < 4) {
          persisted.signedIn = false;
        }
        return persisted;
      },
    }
  )
);

function randomColor(): string {
  const palette = ["#6366f1", "#ec4899", "#10b981", "#f59e0b", "#0ea5e9", "#8b5cf6", "#ef4444", "#14b8a6"];
  return palette[Math.floor(Math.random() * palette.length)];
}

// Selectors / role helpers
export function useCurrentUser() {
  return useStore((s) => s.users.find((u) => u.id === s.currentUserId) ?? null);
}
export function useIsSignedIn() {
  return useStore((s) => s.signedIn);
}
export function useIsAdmin() {
  return useStore((s) => {
    const u = s.users.find((x) => x.id === s.currentUserId);
    return u?.role === "admin";
  });
}
// Filter creates a new array each render, which previously meant every
// component using this hook got a "new" reference on every render — fine
// for rendering, but lethal when used as a useEffect dependency (caused
// the Push-leads dialog to infinite-loop with React error #185). Wrap in
// useShallow so consumers get a stable reference when the underlying user
// rows haven't actually changed.
export function useAgents() {
  return useStore(
    useShallow((s) => s.users.filter((u) => u.role === "agent" && u.active)),
  );
}

/** Unread inbound messages for the current user. */
export function useUnreadMessageCount() {
  return useStore((s) => {
    const me = s.currentUserId;
    return s.messages.filter((m) => m.to_user === me && !m.read_at).length;
  });
}
