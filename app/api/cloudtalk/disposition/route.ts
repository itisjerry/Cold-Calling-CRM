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

  const result = await runAiDisposition(call_id);
  if (!result.ok) {
    return NextResponse.json(result, { status: result.error?.includes("missing") ? 503 : 502 });
  }
  return NextResponse.json(result);
}
