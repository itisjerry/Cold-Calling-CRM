import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseUploadedFile } from "@/lib/file-extractors";
import { extractLeads, type ExtractedLead } from "@/lib/smart-import";
import { companiesMatch, namesMatch, normalizeCompany } from "@/lib/fuzzy-match";

export const runtime = "nodejs";
export const maxDuration = 300; // pdfs + big xlsx + AI extraction can take a while

// Admin-only. Accepts multipart/form-data:
//   - files: 0..N file uploads (csv, xlsx, pdf, text)
//   - text:  optional raw text paste
// Runs each through the right parser → concatenates → sends to Claude →
// returns the structured leads array for the admin to preview/edit/commit.
//
// NOTE: this is a "preview" endpoint. It does NOT write to the DB. The UI sends
// the (possibly admin-edited) list to POST /api/leads/commit-import.

export async function POST(req: Request) {
  const supa = createSupabaseServerClient();
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });

  const { data: profile } = await supa.from("profiles").select("role,org_id").eq("id", user.id).single();
  if (profile?.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Admin only" }, { status: 403 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ ok: false, error: "ANTHROPIC_API_KEY missing on the server. Add it to Vercel env to enable smart imports." }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Use multipart/form-data" }, { status: 400 });
  }

  const files = form.getAll("files").filter((v): v is File => v instanceof File);
  const pasted = (form.get("text") as string | null)?.trim() ?? "";

  if (files.length === 0 && !pasted) {
    return NextResponse.json({ ok: false, error: "Provide at least one file or paste text" }, { status: 400 });
  }

  // Total upload cap — a single 200MB PDF would OOM the lambda before we
  // ever reach the AI. 25MB / file and 50MB total covers normal CSV+PDF
  // workflows without exposing a DoS vector.
  const MAX_FILE_BYTES = 25 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
  let totalBytes = 0;
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { ok: false, error: `File "${f.name}" exceeds 25MB limit.` },
        { status: 413 },
      );
    }
    totalBytes += f.size;
  }
  totalBytes += new TextEncoder().encode(pasted).length;
  if (totalBytes > MAX_TOTAL_BYTES) {
    return NextResponse.json(
      { ok: false, error: "Combined upload exceeds 50MB limit. Split into smaller batches." },
      { status: 413 },
    );
  }

  const sources: { filename: string; kind: string; rowEstimate: number }[] = [];
  const blobs: string[] = [];

  for (const file of files) {
    const buf = Buffer.from(await file.arrayBuffer());
    const parsed = await parseUploadedFile(file.name, file.type, buf);
    sources.push({ filename: parsed.filename, kind: parsed.kind, rowEstimate: parsed.rowEstimate });
    if (parsed.text) blobs.push(`--- file: ${parsed.filename} (${parsed.kind}) ---\n${parsed.text}`);
  }
  if (pasted) {
    sources.push({ filename: "(pasted text)", kind: "text", rowEstimate: pasted.split(/\r?\n/).length });
    blobs.push(`--- pasted text ---\n${pasted}`);
  }

  const combined = blobs.join("\n\n");
  if (!combined.trim()) {
    return NextResponse.json({ ok: false, error: "Files were empty or couldn't be parsed" }, { status: 400 });
  }

  let leads: ExtractedLead[];
  try {
    leads = await extractLeads(combined);
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || "Extraction failed" }, { status: 502 });
  }

  // Dedupe inside the batch by phone (normalized) then email — keep first instance.
  const seen = new Set<string>();
  const deduped = leads.filter((l) => {
    const key = (l.phone?.replace(/\D/g, "").slice(-10) || l.email?.toLowerCase().trim() || "");
    if (!key) return true; // can't dedupe → keep, admin can resolve
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Check against existing leads in this org for duplicates. We look at *every*
  // lead — active, sandboxed, Not Interested, recycle bin — so the same phone
  // number can't be re-imported under a different agent or after a soft-delete.
  type ExistingRow = {
    id: string;
    name: string | null;
    company: string | null;
    owner_id: string | null;
    status: string | null;
    sandboxed: boolean | null;
    deleted_at: string | null;
    phone_normalized: string | null;
    email: string | null;
  };
  type DupInfo = {
    location: "recycled" | "sandbox" | "not_interested" | "admin_queue" | "active";
    location_label: string;
    owner_id: string | null;
    name: string | null;
    company: string | null;
    /** "hard" = phone or email exact match (definitely a duplicate).
     *  "fuzzy" = company + name look similar — admin should sanity-check. */
    match_kind: "hard" | "fuzzy";
  };
  const existingByPhone = new Map<string, ExistingRow>();
  const existingByEmail = new Map<string, ExistingRow>();
  // Fuzzy index: bucket existing rows by normalized company so we don't
  // O(N*M) compare every incoming row against every existing one. Only rows
  // sharing a normalized company token are candidates for the similarity
  // check below.
  const existingByCompany = new Map<string, ExistingRow[]>();
  const allExisting: ExistingRow[] = [];
  if (profile?.org_id) {
    const { data } = await supa
      .from("leads")
      .select("id,name,company,owner_id,status,sandboxed,deleted_at,phone_normalized,email")
      .eq("org_id", profile.org_id);
    (data as ExistingRow[] ?? []).forEach((r) => {
      allExisting.push(r);
      if (r.phone_normalized) existingByPhone.set(r.phone_normalized, r);
      if (r.email) existingByEmail.set(r.email.toLowerCase().trim(), r);
      const cKey = normalizeCompany(r.company);
      if (cKey) {
        const arr = existingByCompany.get(cKey) ?? [];
        arr.push(r);
        existingByCompany.set(cKey, arr);
      }
    });
  }

  // Resolve agent names so the admin sees "owned by Sarah" instead of a uuid.
  const ownerIds = new Set<string>();
  existingByPhone.forEach((r) => { if (r.owner_id) ownerIds.add(r.owner_id); });
  existingByEmail.forEach((r) => { if (r.owner_id) ownerIds.add(r.owner_id); });
  const ownerNames = new Map<string, string>();
  if (ownerIds.size > 0) {
    const { data } = await supa
      .from("profiles")
      .select("id,full_name")
      .in("id", Array.from(ownerIds));
    (data ?? []).forEach((p: any) => { if (p.full_name) ownerNames.set(p.id, p.full_name); });
  }

  function classify(r: ExistingRow, kind: "hard" | "fuzzy"): DupInfo {
    let location: DupInfo["location"];
    let label: string;
    const owner = r.owner_id ? (ownerNames.get(r.owner_id) ?? "an agent") : null;
    if (r.deleted_at) {
      location = "recycled";
      label = "Recycle Bin";
    } else if (r.status === "Not Interested") {
      location = "not_interested";
      label = owner ? `Not Interested · ${owner}` : "Not Interested";
    } else if (r.sandboxed) {
      location = "sandbox";
      label = owner ? `Sandbox · ${owner}` : "Sandbox";
    } else if (!r.owner_id) {
      location = "admin_queue";
      label = "Admin queue";
    } else {
      location = "active";
      label = `Active · ${owner ?? "an agent"}`;
    }
    return { location, location_label: label, owner_id: r.owner_id, name: r.name, company: r.company, match_kind: kind };
  }

  // Hard match → phone or email exact (definitely a dup, skip on commit).
  // Fuzzy match → same company (Jaro-Winkler ≥ 0.92) + same person name.
  // Fuzzy hits are flagged for admin review but NOT auto-skipped — the admin
  // decides whether it's actually the same person or a coworker.
  function findHard(l: ExtractedLead): ExistingRow | null {
    const pNorm = l.phone?.replace(/\D/g, "").slice(-10) ?? null;
    const eNorm = l.email?.toLowerCase().trim() ?? null;
    return (pNorm && existingByPhone.get(pNorm)) || (eNorm && existingByEmail.get(eNorm)) || null;
  }
  function findFuzzy(l: ExtractedLead): ExistingRow | null {
    const cKey = normalizeCompany(l.company);
    if (!cKey) return null;
    // Direct bucket hit first.
    const bucket = existingByCompany.get(cKey);
    if (bucket) {
      for (const r of bucket) {
        if (namesMatch(l.name, r.name)) return r;
      }
    }
    // Fall back to a similarity scan across the *keys* — catches "Acme" vs
    // "Acme Holdings" where the bucket keys differ. O(unique-companies)
    // which is much smaller than O(all-leads).
    for (const [otherKey, rows] of existingByCompany) {
      if (otherKey === cKey) continue;
      if (!companiesMatch(cKey, otherKey)) continue;
      for (const r of rows) {
        if (namesMatch(l.name, r.name)) return r;
      }
    }
    return null;
  }

  const annotated = deduped.map((l) => {
    const hard = findHard(l);
    if (hard) {
      return { ...l, _duplicate: true as const, _dup_info: classify(hard, "hard") };
    }
    const fuzzy = findFuzzy(l);
    if (fuzzy) {
      // Mark as needs_review (don't auto-skip on commit) and attach context.
      return {
        ...l,
        _duplicate: false as const,
        _dup_info: classify(fuzzy, "fuzzy"),
        needs_review: true,
        review_reason: l.review_reason ||
          `Possible duplicate of ${fuzzy.name ?? "an existing lead"}${fuzzy.company ? ` at ${fuzzy.company}` : ""}.`,
      };
    }
    return { ...l, _duplicate: false as const };
  });

  return NextResponse.json({
    ok: true,
    sources,
    total_raw: leads.length,
    after_dedupe: deduped.length,
    duplicates: annotated.filter((l) => l._duplicate).length,
    leads: annotated,
  });
}
