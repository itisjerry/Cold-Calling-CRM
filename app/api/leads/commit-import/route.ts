import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { resolveTimezone } from "@/lib/timezones";

export const runtime = "nodejs";

type IncomingLead = {
  name: string;
  company?: string | null;
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  industry?: string | null;
  service_interest?: string | null;
  service_category?: string | null;
  source?: string | null;
  scenario?: string | null;
  priority?: "urgent" | "high" | "normal" | "low";
  temperature?: "Hot" | "Warm" | "Cold";
  tags?: string[];
  owner_id?: string | null;
};

function normalizePhone(p: string | null | undefined) {
  if (!p) return null;
  const digits = p.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export async function POST(req: Request) {
  const supa = createSupabaseServerClient();
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });

  const { data: profile } = await supa.from("profiles").select("role,org_id").eq("id", user.id).single();
  if (profile?.role !== "admin") return NextResponse.json({ ok: false, error: "Admin only" }, { status: 403 });
  if (!profile?.org_id) return NextResponse.json({ ok: false, error: "No org on profile" }, { status: 500 });

  const body = await req.json().catch(() => ({})) as { leads?: IncomingLead[]; skip_duplicates?: boolean };
  const leads = body.leads ?? [];
  if (!Array.isArray(leads) || leads.length === 0) {
    return NextResponse.json({ ok: false, error: "No leads to import" }, { status: 400 });
  }

  const svc = createSupabaseServiceClient();
  let inserted = 0;
  let inserted_with_owner = 0;
  let inserted_unassigned_no_phone = 0;
  let skipped = 0;
  const errors: { name?: string; error: string }[] = [];

  // Pre-fetch existing keys for dedupe. We scan *all* leads in the org —
  // including soft-deleted (recycle bin), sandboxed, and Not Interested rows —
  // so an admin can't accidentally re-import a number they've already chosen
  // to throw away or that another agent already owns.
  const existingKeys = new Set<string>();
  if (body.skip_duplicates !== false) {
    const { data } = await svc.from("leads").select("phone_normalized,email").eq("org_id", profile.org_id);
    (data ?? []).forEach((r: any) => {
      if (r.phone_normalized) existingKeys.add(`p:${r.phone_normalized}`);
      if (r.email) existingKeys.add(`e:${r.email.toLowerCase().trim()}`);
    });
  }

  for (const l of leads) {
    if (!l.name?.trim()) { skipped++; errors.push({ name: l.name, error: "Missing name" }); continue; }

    const pNorm = normalizePhone(l.phone);
    const eNorm = l.email?.toLowerCase().trim() ?? null;
    if (body.skip_duplicates !== false) {
      if (pNorm && existingKeys.has(`p:${pNorm}`)) { skipped++; continue; }
      if (eNorm && existingKeys.has(`e:${eNorm}`)) { skipped++; continue; }
    }

    // Hard rule: a lead can only be pushed to an agent if it has a phone number.
    // Numberless leads stay in admin's queue (owner_id = null) regardless of
    // what owner the admin selected on the import preview. Admin fills in the
    // phone later, then assigns from /admin/leads.
    const hasPhone = !!(l.phone && l.phone.trim());
    const effectiveOwner = hasPhone ? (l.owner_id ?? null) : null;

    const row = {
      org_id: profile.org_id,
      owner_id: effectiveOwner,
      name: l.name.trim(),
      company: l.company ?? null,
      title: l.title ?? null,
      email: eNorm,
      phone: l.phone ?? null,
      phone_normalized: pNorm,
      city: l.city ?? null,
      state: l.state ?? null,
      country: l.country ?? null,
      timezone: resolveTimezone(l.city, l.state, l.country),
      industry: l.industry ?? null,
      service_interest: l.service_interest ?? null,
      service_category: l.service_category ?? null,
      source: l.source ?? null,
      scenario: l.scenario ?? null,
      priority: (l.priority ?? "normal") as any,
      tags: l.tags ?? [],
      status: "New" as any,
      temperature: (l.temperature ?? "Warm") as any,
      pipeline: "New" as any,
    };

    const { error } = await svc.from("leads").insert(row);
    if (error) {
      errors.push({ name: l.name, error: error.message });
      skipped++;
    } else {
      inserted++;
      if (hasPhone) inserted_with_owner += effectiveOwner ? 1 : 0;
      else inserted_unassigned_no_phone++;
      if (pNorm) existingKeys.add(`p:${pNorm}`);
      if (eNorm) existingKeys.add(`e:${eNorm}`);
    }
  }

  return NextResponse.json({
    ok: true,
    inserted,
    inserted_with_owner,
    inserted_unassigned_no_phone,
    skipped,
    errors,
  });
}
