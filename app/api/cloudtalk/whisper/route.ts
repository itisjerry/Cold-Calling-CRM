import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { whisperIntoCall, isCloudTalkConfigured } from "@/lib/cloudtalk";

export const runtime = "nodejs";

// Admin-only: whisper into a live call. The coach hears + speaks to the agent,
// but the lead can't hear the coach.
export async function POST(req: Request) {
  if (!isCloudTalkConfigured()) {
    return NextResponse.json({ ok: false, error: "CloudTalk not configured" }, { status: 503 });
  }

  const supa = createSupabaseServerClient();
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });

  const { data: profile } = await supa.from("profiles").select("role, cloudtalk_agent_id").eq("id", user.id).single();
  if (profile?.role !== "admin" && profile?.role !== "manager") {
    return NextResponse.json({ ok: false, error: "Admin/manager only" }, { status: 403 });
  }
  if (!profile?.cloudtalk_agent_id) {
    return NextResponse.json({ ok: false, error: "You have no cloudtalk_agent_id mapped" }, { status: 412 });
  }

  const { call_uuid } = (await req.json().catch(() => ({}))) as { call_uuid?: string };
  if (!call_uuid) return NextResponse.json({ ok: false, error: "call_uuid required" }, { status: 400 });

  try {
    await whisperIntoCall({ callUuid: call_uuid, coachAgentId: profile.cloudtalk_agent_id });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || "Whisper failed" }, { status: 502 });
  }
}
