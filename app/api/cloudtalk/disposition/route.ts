import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { runAiDisposition } from "@/lib/ai-disposition";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const { call_id } = (await req.json().catch(() => ({}))) as { call_id?: string };
  if (!call_id) return NextResponse.json({ ok: false, error: "call_id required" }, { status: 400 });

  const supa = createSupabaseServerClient();
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });

  // Verify the call belongs to the caller's org — RLS would normally enforce
  // this on a SELECT, but we still gate the AI dispatch route so callers
  // can't probe call_ids that belong to other orgs (the AI run would be a
  // server-side service-role op that bypasses RLS).
  const { data: caller } = await supa.from("profiles").select("org_id").eq("id", user.id).single();
  if (!caller?.org_id) {
    return NextResponse.json({ ok: false, error: "No org on profile" }, { status: 403 });
  }
  const { data: call, error: callErr } = await supa
    .from("calls").select("org_id").eq("id", call_id).maybeSingle();
  if (callErr || !call) {
    return NextResponse.json({ ok: false, error: "Call not found" }, { status: 404 });
  }
  if (call.org_id !== caller.org_id) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const result = await runAiDisposition(call_id);
  if (!result.ok) {
    return NextResponse.json(result, { status: result.error?.includes("missing") ? 503 : 502 });
  }
  return NextResponse.json(result);
}
