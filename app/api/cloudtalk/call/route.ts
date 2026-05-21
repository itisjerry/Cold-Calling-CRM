import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { clickToCall, defaultAgentId, isCloudTalkConfigured, toE164 } from "@/lib/cloudtalk";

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

  const e164 = toE164(phone, process.env.CLOUDTALK_DEFAULT_COUNTRY_CODE || "1");
  if (!e164) {
    return NextResponse.json(
      { ok: false, error: `Phone "${phone}" couldn't be parsed into E.164. Edit the lead's phone to include country code (e.g. +15551234567).` },
      { status: 400 },
    );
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

  // If a lead_id is attached, confirm it belongs to the caller's org BEFORE
  // we write the calls row via the service client (which bypasses RLS).
  if (lead_id) {
    if (!profile?.org_id) {
      return NextResponse.json({ ok: false, error: "No org on profile" }, { status: 403 });
    }
    const { data: lead, error: leadErr } = await supa
      .from("leads").select("org_id").eq("id", lead_id).maybeSingle();
    if (leadErr || !lead) {
      return NextResponse.json({ ok: false, error: "Lead not found" }, { status: 404 });
    }
    if (lead.org_id !== profile.org_id) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    }
  }

  try {
    const result = await clickToCall(agentId, e164);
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
          to_number: e164,
          status: "dialing",
          started_at: new Date().toISOString(),
        },
        { onConflict: "cloudtalk_call_uuid", ignoreDuplicates: false },
      );
    }

    return NextResponse.json({ ok: true, call_uuid: callUuid, agent_id: agentId });
  } catch (err: any) {
    // Translate CloudTalk's terse codes into something an agent can act on.
    const status = err?.status as number | undefined;
    const raw = err?.message ?? "CloudTalk request failed";
    let hint = raw;
    if (status === 401) {
      hint = "CloudTalk auth failed — check CLOUDTALK_API_KEY_ID / CLOUDTALK_API_SECRET on the server.";
    } else if (status === 403) {
      hint = `CloudTalk refused the call (403). Most likely causes: (1) the agent (id ${agentId}) isn't logged into the CloudTalk Phone or isn't allowed to dial this number, (2) the lead's number isn't reachable on your plan, or (3) the agent has no outbound number assigned. Open phone.cloudtalk.io, sign in as the mapped agent, and retry.`;
    } else if (status === 404) {
      hint = `CloudTalk agent ${agentId} not found. Map a valid agent id in admin or set CLOUDTALK_DEFAULT_AGENT_ID.`;
    }
    return NextResponse.json(
      { ok: false, error: hint, status, raw },
      { status: 502 },
    );
  }
}
