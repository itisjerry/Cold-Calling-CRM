import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { clickToCall, defaultAgentId, isCloudTalkConfigured } from "@/lib/cloudtalk";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!isCloudTalkConfigured()) {
    return NextResponse.json(
      { ok: false, error: "CloudTalk is not configured. Set CLOUDTALK_API_KEY_ID and CLOUDTALK_API_SECRET." },
      { status: 503 },
    );
  }

  let payload: { lead_id?: string; phone?: string; agent_id?: string };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const { lead_id, phone } = payload;
  if (!phone) {
    return NextResponse.json({ ok: false, error: "phone is required" }, { status: 400 });
  }

  const supa = createSupabaseServerClient();
  const { data: { user } } = await supa.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
  }

  // Look up the signed-in user's mapped CloudTalk agent_id.
  const { data: profile } = await supa
    .from("profiles")
    .select("org_id, cloudtalk_agent_id")
    .eq("id", user.id)
    .single();

  const agentId = payload.agent_id || profile?.cloudtalk_agent_id || defaultAgentId();
  if (!agentId) {
    return NextResponse.json(
      { ok: false, error: "No CloudTalk agent_id available for this user. Map one in admin." },
      { status: 503 },
    );
  }

  try {
    const result = await clickToCall(agentId, phone);
    const callUuid = result?.responseData?.call_uuid ?? null;

    // Best-effort: write a `calls` row immediately so the UI reacts. The webhook
    // will upsert it later with status/duration/recording.
    if (lead_id && profile?.org_id) {
      const svc = createSupabaseServiceClient();
      await svc.from("calls").upsert(
        {
          org_id: profile.org_id,
          lead_id,
          agent_id: user.id,
          cloudtalk_call_uuid: callUuid ?? undefined,
          cloudtalk_agent_id: agentId,
          direction: "outbound",
          to_number: phone,
          status: "dialing",
          started_at: new Date().toISOString(),
        },
        { onConflict: "cloudtalk_call_uuid", ignoreDuplicates: false },
      );
    }

    return NextResponse.json({ ok: true, call_uuid: callUuid, agent_id: agentId });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message ?? "CloudTalk request failed", status: err?.status },
      { status: 502 },
    );
  }
}
