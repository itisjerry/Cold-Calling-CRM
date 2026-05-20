"use client";
// In-browser data store with Supabase passthrough.
// If Supabase env vars are present, queries hit Supabase via the browser client.
// Otherwise we operate in "demo mode" from localStorage so the app is usable instantly.

import { create } from "zustand";
import { persist } from "zustand/middleware";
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
  persistLead, persistLeadsBulk, persistHistory, persistTask, persistReminder, persistProject,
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
  addUser: (u: Partial<User>) => User;
  updateUser: (id: string, patch: Partial<User>) => void;
  deactivateUser: (id: string) => void;

  loadSampleData: () => void;
  wipe: () => void;

  // Supabase sync
  hydrateFromSupabase: (data: {
    leads?: Lead[]; history?: LeadHistory[]; projects?: Project[];
    tasks?: Task[]; reminders?: Reminder[];
  }) => void;
  applyRealtime: (table: string, event: "INSERT" | "UPDATE" | "DELETE", row: any) => void;

  // leads
  addLead: (lead: Partial<Lead>) => Lead;
  addLeadsBulk: (leads: Partial<Lead>[]) => number;
  updateLead: (id: string, patch: Partial<Lead>) => void;
  deleteLead: (id: string) => void;
  bulkUpdate: (ids: string[], patch: Partial<Lead>) => void;
  bulkDelete: (ids: string[]) => void;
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
  sendToSandbox: (lead_id: string) => void;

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

  // saved views
  saveView: (v: Partial<SavedView> & { name: string; scope: SavedView["scope"]; query: SavedView["query"] }) => SavedView;
  deleteView: (id: string) => void;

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

      addUser: (u) => {
        const user: User = {
          id: u.id ?? uid("user-"),
          org_id: "demo",
          full_name: u.full_name ?? "Unnamed",
          email: u.email ?? "",
          avatar_color: u.avatar_color ?? randomColor(),
          role: u.role ?? "agent",
          active: u.active ?? true,
          created_at: nowIso(),
        };
        set({ users: [...get().users, user] });
        return user;
      },

      updateUser: (id, patch) =>
        set({ users: get().users.map((u) => (u.id === id ? { ...u, ...patch } : u)) }),

      deactivateUser: (id) =>
        set({ users: get().users.map((u) => (u.id === id ? { ...u, active: false } : u)) }),

      loadSampleData: () => {
        // Real-data mode: no dummy seeds. We just mark the workspace as seeded so
        // signIn() doesn't re-run this every login. Leads, tasks, etc. come from
        // Supabase (or CSV import) at runtime.
        set({
          leads: [],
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
          leads: [], history: [], projects: [], tasks: [],
          reminders: [], updateRequests: [], notifications: [], activity: [],
          seeded: false,
        }),

      hydrateFromSupabase: (data) => {
        set({
          leads:     data.leads     ?? [],
          history:   data.history   ?? [],
          projects:  data.projects  ?? [],
          tasks:     data.tasks     ?? [],
          reminders: data.reminders ?? [],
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
          if (table === "leads")        set({ leads:     remove(get().leads) });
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
            created_at: row.created_at ?? nowIso(),
            updated_at: row.updated_at ?? nowIso(),
          };
          set({ leads: upsert(get().leads, mapped) });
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

      deleteLead: (id) => {
        const victim = get().leads.find((l) => l.id === id);
        set({
          leads: get().leads.filter((l) => l.id !== id),
          history: get().history.filter((h) => h.lead_id !== id),
        });
        if (victim) persistLead(victim, "delete");
      },

      bulkUpdate: (ids, patch) => {
        const set2 = new Set(ids);
        const next = get().leads.map((l) => (set2.has(l.id) ? { ...l, ...patch, updated_at: nowIso() } : l));
        set({ leads: next });
        next.filter((l) => set2.has(l.id)).forEach((l) => persistLead(l));
      },
      bulkDelete: (ids) => {
        const set2 = new Set(ids);
        const victims = get().leads.filter((l) => set2.has(l.id));
        set({
          leads: get().leads.filter((l) => !set2.has(l.id)),
          history: get().history.filter((h) => !set2.has(h.lead_id)),
        });
        victims.forEach((v) => persistLead(v, "delete"));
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
        });
        get().addHistory({ lead_id, type: "status", disposition: null, note: "Restored from Sandbox — attempts reset to 0." });
      },

      sendToSandbox: (lead_id) => {
        get().updateLead(lead_id, { sandboxed: true, next_attempt_at: null });
        get().addHistory({ lead_id, type: "status", disposition: null, note: "Manually moved to Sandbox." });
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
          id: uid("ur-"),
          org_id: "demo",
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
        set({
          updateRequests: get().updateRequests.map((r) =>
            r.id === id ? { ...r, reply, status: "answered", answered_at: nowIso() } : r
          ),
        });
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
      acknowledgeUpdateRequest: (id) =>
        set({
          updateRequests: get().updateRequests.map((r) =>
            r.id === id ? { ...r, status: "acknowledged" } : r
          ),
        }),

      pushNotification: (n) => {
        const note: Notification = {
          id: uid("n-"),
          user_id: n.user_id,
          org_id: "demo",
          kind: n.kind,
          title: n.title,
          body: n.body ?? null,
          link: n.link ?? null,
          read_at: null,
          created_at: nowIso(),
        };
        set({ notifications: [note, ...get().notifications] });
        return note;
      },
      markNotificationRead: (id) =>
        set({
          notifications: get().notifications.map((n) =>
            n.id === id ? { ...n, read_at: nowIso() } : n
          ),
        }),
      markAllNotificationsRead: (userId) =>
        set({
          notifications: get().notifications.map((n) =>
            n.user_id === userId && !n.read_at ? { ...n, read_at: nowIso() } : n
          ),
        }),
      clearNotification: (id) =>
        set({ notifications: get().notifications.filter((n) => n.id !== id) }),

      logActivity: (e) => {
        const actor = get().currentUserId;
        const ev: ActivityEvent = {
          id: uid("ev-"),
          org_id: "demo",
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
      },

      saveView: (v) => {
        const actor = get().currentUserId;
        const sv: SavedView = {
          id: uid("v-"),
          org_id: "demo",
          user_id: v.user_id ?? actor,
          scope: v.scope,
          name: v.name,
          query: v.query,
          shared: v.shared ?? false,
          created_at: nowIso(),
        };
        set({ savedViews: [sv, ...get().savedViews] });
        return sv;
      },
      deleteView: (id) =>
        set({ savedViews: get().savedViews.filter((v) => v.id !== id) }),

      sendMessage: (m) => {
        const actor = get().currentUserId;
        const msg: Message = {
          id: uid("msg-"),
          org_id: "demo",
          from_user: actor,
          to_user: m.to_user,
          body: m.body,
          lead_id: m.lead_id ?? null,
          project_id: m.project_id ?? null,
          read_at: null,
          created_at: nowIso(),
        };
        set({ messages: [msg, ...get().messages] });
        get().pushNotification({
          user_id: m.to_user,
          kind: "system",
          title: "New message",
          body: m.body.slice(0, 120),
          link: `/messages`,
        });
        return msg;
      },
      markMessageRead: (id) =>
        set({
          messages: get().messages.map((m) =>
            m.id === id ? { ...m, read_at: nowIso() } : m
          ),
        }),
      markThreadRead: (otherUserId) => {
        const me = get().currentUserId;
        set({
          messages: get().messages.map((m) =>
            m.from_user === otherUserId && m.to_user === me && !m.read_at
              ? { ...m, read_at: nowIso() }
              : m
          ),
        });
      },

      updateSettings: (patch) => set({ settings: { ...get().settings, ...patch } }),
      updateBranding: (patch) =>
        set({
          settings: {
            ...get().settings,
            branding: { ...(get().settings.branding ?? DEFAULT_BRANDING), ...patch },
          },
        }),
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
export function useAgents() {
  return useStore((s) => s.users.filter((u) => u.role === "agent" && u.active));
}

/** Unread inbound messages for the current user. */
export function useUnreadMessageCount() {
  return useStore((s) => {
    const me = s.currentUserId;
    return s.messages.filter((m) => m.to_user === me && !m.read_at).length;
  });
}
