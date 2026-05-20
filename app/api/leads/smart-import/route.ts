import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseUploadedFile } from "@/lib/file-extractors";
import { extractLeads, type ExtractedLead } from "@/lib/smart-import";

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

  // Check against existing leads in this org for duplicates.
  const existingKeys = new Set<string>();
  if (profile?.org_id) {
    const { data } = await supa
      .from("leads")
      .select("phone_normalized,email")
      .eq("org_id", profile.org_id);
    (data ?? []).forEach((r: any) => {
      if (r.phone_normalized) existingKeys.add(`p:${r.phone_normalized}`);
      if (r.email) existingKeys.add(`e:${r.email.toLowerCase().trim()}`);
    });
  }

  const annotated = deduped.map((l) => {
    const pNorm = l.phone?.replace(/\D/g, "").slice(-10) ?? null;
    const eNorm = l.email?.toLowerCase().trim() ?? null;
    const isDup = (pNorm && existingKeys.has(`p:${pNorm}`)) || (eNorm && existingKeys.has(`e:${eNorm}`));
    return { ...l, _duplicate: !!isDup };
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
