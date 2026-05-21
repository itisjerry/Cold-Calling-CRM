// Shared taxonomies for lead category + lifecycle reasons. Every dropdown,
// AI prompt, and filter UI sources its options from here so the lists stay
// consistent across the app. "Other" always means free-form text.

export const SERVICE_CATEGORIES = [
  "Web Design",
  "New Website",
  "Redesign",
  "SEO",
  "SMM",
  "Branding",
  "Ecommerce",
  "Mobile App",
  "Other",
] as const;

export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

// Tailwind color classes per category. Used by the badge component so each
// category reads as a distinct chip at a glance during call mode.
export const SERVICE_CATEGORY_COLORS: Record<string, string> = {
  "Web Design":  "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
  "New Website": "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  "Redesign":    "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  "SEO":         "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  "SMM":         "bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/30",
  "Branding":    "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
  "Ecommerce":   "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30",
  "Mobile App":  "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30",
  "Other":       "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/30",
};

export function categoryColor(cat?: string | null): string {
  if (!cat) return "bg-muted text-muted-foreground border-border";
  return SERVICE_CATEGORY_COLORS[cat] ?? SERVICE_CATEGORY_COLORS["Other"];
}

// Sandbox reasons — surfaced when an agent or admin manually sandboxes a lead,
// and as a default label when the scheduler auto-sandboxes after max attempts.
export const SANDBOX_REASONS = [
  "No response",
  "Voicemail loop",
  "Wrong number",
  "Gatekeeper blocked",
  "Not decision-maker",
  "Bad timing",
  "Reached max attempts",
  "Other",
] as const;

// Phone-number labels — a lead can have multiple numbers (direct, cell, office,
// etc.). The primary number still lives in lead.phone; the rest are stored on
// lead.additional_phones as [{ label, number }]. Keep this list short — labels
// are presets but "Other" lets the user type a custom one.
export const PHONE_LABELS = [
  "Direct",
  "Cell",
  "Office",
  "Home",
  "Other",
] as const;

export type PhoneLabel = (typeof PHONE_LABELS)[number];

// Recycle Bin reasons — captured at delete time so the admin can later filter
// "show me everything we threw out because they wanted SEO" etc.
export const RECYCLE_REASONS = [
  "Irrelevant — wrong target",
  "Needs SEO",
  "Needs SMM",
  "Duplicate",
  "Incomplete data",
  "Bad data",
  "Test entry",
  "Other",
] as const;
