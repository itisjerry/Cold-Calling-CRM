import type { Lead, LeadHistory, Project, Task, User } from "@/types";

const DEMO_ORG = "demo";

// Real-mode seats — kept in sync with Supabase profiles. Login matches by email,
// so these IDs are local-only; Supabase auth IDs live in the auth.users / profiles tables.
export const SAMPLE_USERS: User[] = [
  { id: "user-admin", org_id: DEMO_ORG, full_name: "Yahya Malik",   email: "yahyamalik.ofc@gmail.com", avatar_color: "#6366f1", role: "admin", active: true, created_at: new Date(Date.now() - 90 * 86400000).toISOString() },
  { id: "user-malik", org_id: DEMO_ORG, full_name: "Malik Mustafa", email: "malik.mustafa@helio.crm",  avatar_color: "#ec4899", role: "agent", active: true, created_at: new Date().toISOString() },
];

// Dummy lead / history / project / task seeds intentionally removed —
// the CRM is now in real-data mode. Import a CSV or add leads manually.
export const SAMPLE_LEADS: Lead[] = [];
export const SAMPLE_HISTORY: LeadHistory[] = [];
export const SAMPLE_PROJECTS: Project[] = [];
export const SAMPLE_TASKS: Task[] = [];
