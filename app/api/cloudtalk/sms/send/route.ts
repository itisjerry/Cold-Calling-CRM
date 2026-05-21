import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { sendSms, isCloudTalkConfigured, defaultAgentId } from "@/lib/cloudtalk";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!isCloudTalkConfigured()) {
    return NextResponse.json({ ok: false, error: "CloudTalk not configured" }, { status: 503 });
  }

  let payload: { lead_id?: string; to: string; body: string };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }
  if (!payload.to || !payload.body) {
    return NextResponse.json({ ok: false, error: "to + body required" }, { status: 400 });
  }

  const supa = createSupabaseServerClient();
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });

  const { data: profile } = await supa.from("profiles").select("org_id, cloudtalk_agent_id").eq("id", user.id).single();
  const agentId = profile?.cloudtalk_agent_id || defaultAgentId();
  if (!agentId) {
    return NextResponse.json({ ok: false, error: "No CloudTalk agent_id on this user" }, { status: 503 });
  }
  if (!profile?.org_id) {
    return NextResponse.json({ ok: false, error: "No org on profile" }, { status: 403 });
  }

  // If a lead_id is attached, verify it belongs to the caller's org BEFORE we
  // write via the service client (which bypasses RLS). Without this check, an
  // authenticated agent could attach an outbound SMS to any lead id they guess.
  if (payload.lead_id) {
    const { data: lead, error: leadErr } = await supa
      .from("leads").select("org_id").eq("id", payload.lead_id).maybeSingle();
    if (leadErr || !lead) {
      return NextResponse.json({ ok: false, error: "Lead not found" }, { status: 404 });
    }
    if (lead.org_id !== profile.org_id) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    }
  }

  try {
    const result = await sendSms({ agentId, toNumber: payload.to, body: payload.body });
    const messageId = result?.responseData?.message_id ?? null;

    // Persist immediately so the UI sees the outgoing message without waiting for the webhook.
    const svc = createSupabaseServiceClient();
    await svc.from("sms_messages").insert({
      org_id: profile.org_id,
      lead_id: payload.lead_id ?? null,
      agent_id: user.id,
      cloudtalk_message_id: messageId,
      direction: "outbound",
      from_number: null,
      to_number: payload.to,
      body: payload.body,
      status: "sent",
      raw: result as any,
    });

    return NextResponse.json({ ok: true, message_id: messageId });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || "send failed" }, { status: 502 });
  }
}
