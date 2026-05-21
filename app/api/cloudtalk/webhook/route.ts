import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

// CloudTalk webhook receiver.
// Configure in CloudTalk → Dashboard → Account → Integrations → Webhooks.
// Add a shared secret as `?secret=<CLOUDTALK_WEBHOOK_SECRET>` query param
// (CloudTalk doesn't sign payloads, so we use a URL secret to authenticate).
//
// Events we handle:
//   - call.started, call.answered, call.ringing
//   - call.ended (with talking_time, recording url)
//   - call.missed
//   - sms.received, sms.sent (or "message.received" / "message.sent" — both handled)
//
// Anything we don't know is still stored in webhook_events so we can iterate.

// TODO multi-tenant: resolve org from profile.cloudtalk_agent_id once we
// onboard a second org. For now CloudTalk webhooks land on the first org.
const ORG_ID = "00000000-0000-0000-0000-000000000001";

function normalizePhone(p: string | null | undefined) {
  if (!p) return null;
  const digits = p.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export async function POST(req: Request) {
  // Require the shared secret to be configured AND to match the request.
  // Without this guard, an unset env var let any anonymous POST mutate
  // calls/sms_messages and create leads.
  const expectedSecret = process.env.CLOUDTALK_WEBHOOK_SECRET;
  const url = new URL(req.url);
  const providedSecret = url.searchParams.get("secret");
  if (!expectedSecret || providedSecret !== expectedSecret) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }

  const supa = createSupabaseServiceClient();

  // CloudTalk's webhook shape varies by event. Common keys:
  //   event/type, call_uuid, agent_id, type (incoming/outgoing), external_number,
  //   internal_number, talking_time, total_time, recording_url, started_at, ended_at
  //   For SMS: message_id, number_from, number_to, text
  const eventType: string =
    payload.event || payload.event_type || payload.type || "unknown";
  const callUuid: string | undefined = payload.call_uuid || payload.uuid;
  const messageId: string | undefined = payload.message_id;
  const externalId = callUuid || messageId || null;

  // 1. Always log raw payload (debug + replay).
  await supa.from("webhook_events").insert({
    source: "cloudtalk",
    event_type: eventType,
    external_id: externalId,
    payload,
    processed_at: new Date().toISOString(),
  });

  // 2. Try to match a lead by either party's phone number.
  async function matchLeadId(phones: (string | null | undefined)[]) {
    const normalized = Array.from(new Set(phones.map(normalizePhone).filter(Boolean))) as string[];
    if (!normalized.length) return null;
    const { data } = await supa
      .from("leads")
      .select("id, phone_normalized")
      .in("phone_normalized", normalized)
      .limit(1);
    return data?.[0]?.id ?? null;
  }

  async function autoCreateLeadForInbound(fromPhone: string | null | undefined): Promise<string | null> {
    if (!fromPhone) return null;
    const { data: inserted } = await supa
      .from("leads")
      .insert({
        org_id: ORG_ID,
        name: `Inbound caller ${fromPhone}`,
        phone: fromPhone,
        source: "Inbound caller (auto)",
        status: "New" as any,
        temperature: "Warm" as any,
        auto_created_at: new Date().toISOString(),
        auto_created_source: "cloudtalk_inbound",
      })
      .select("id")
      .single();
    return inserted?.id ?? null;
  }

  // 3. Try to match agent by CloudTalk agent_id.
  async function matchAgentId(ctAgentId: string | number | undefined) {
    if (!ctAgentId) return null;
    const { data } = await supa
      .from("profiles")
      .select("id")
      .eq("cloudtalk_agent_id", String(ctAgentId))
      .limit(1);
    return data?.[0]?.id ?? null;
  }

  try {
    if (eventType.startsWith("call.") || eventType.startsWith("call_")) {
      const direction =
        (payload.type || payload.direction || "").toLowerCase().includes("in")
          ? "inbound"
          : "outbound";

      const fromNumber = payload.from || payload.number_from || (direction === "inbound" ? payload.external_number : payload.internal_number);
      const toNumber   = payload.to   || payload.number_to   || (direction === "inbound" ? payload.internal_number : payload.external_number);

      let leadId = await matchLeadId([fromNumber, toNumber]);
      // Auto-create stub lead for INBOUND from an unknown number so the call
      // gets a home in the CRM and the agent can enrich it later.
      if (!leadId && direction === "inbound" && fromNumber) {
        leadId = await autoCreateLeadForInbound(fromNumber);
      }
      const agentId = await matchAgentId(payload.agent_id);

      // status mapping
      let status = "ringing";
      if (eventType.includes("answer")) status = "answered";
      else if (eventType.includes("missed")) status = "missed";
      else if (eventType.includes("end")) status = "ended";
      else if (eventType.includes("voicemail")) status = "voicemail";

      // Upsert on the cloudtalk_call_uuid so multiple events for one call collapse into one row.
      if (callUuid) {
        const recording = payload.recording_url || payload.recording?.url || null;
        const duration  = payload.talking_time ?? payload.duration_seconds ?? 0;
        const started   = payload.started_at || payload.created_at || null;
        const ended     = payload.ended_at || (status === "ended" || status === "missed" ? new Date().toISOString() : null);

        const row = {
          org_id: ORG_ID,
          lead_id: leadId,
          agent_id: agentId,
          cloudtalk_call_uuid: callUuid,
          cloudtalk_agent_id: payload.agent_id ? String(payload.agent_id) : null,
          direction,
          from_number: fromNumber ?? null,
          to_number:   toNumber ?? null,
          status,
          duration_seconds: Number(duration) || 0,
          recording_url: recording,
          started_at: started,
          ended_at: ended,
          raw: payload,
        };

        // upsert
        await supa.from("calls").upsert(row, { onConflict: "cloudtalk_call_uuid" });

        // Missed inbound → enqueue a recurring 5-min follow-up. A pg_cron job
        // re-fires the reminder every 5 minutes during 9–5 ET until either an
        // outbound call connects (auto-resolves via DB trigger) or an admin
        // closes the lead. First reminder fires immediately.
        if (status === "missed" && direction === "inbound" && leadId) {
          await supa.from("missed_call_followups").upsert(
            { lead_id: leadId, org_id: ORG_ID, agent_id: agentId, raw: payload },
            { onConflict: "lead_id" },
          );
          await supa.from("reminders").insert({
            org_id: ORG_ID,
            user_id: agentId,
            lead_id: leadId,
            message: "Missed inbound call — try again now. Will re-remind every 5 min during 9–5 ET.",
            fires_at: new Date().toISOString(),
          });
          await supa.from("leads").update({
            next_callback_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          }).eq("id", leadId);
        }
      }
    } else if (eventType.includes("transcript")) {
      // CloudTalk transcription event. Payload generally includes call_uuid + text.
      const transcript: string | undefined = payload.transcript || payload.text || payload.transcription;
      if (callUuid && transcript) {
        const { data: row } = await supa.from("calls")
          .update({ transcript, transcription_status: "ready" })
          .eq("cloudtalk_call_uuid", callUuid)
          .select("id")
          .single();

        // Fire-and-forget: trigger AI disposition now that we have a transcript.
        if (row?.id && process.env.ANTHROPIC_API_KEY) {
          const origin = new URL(req.url).origin;
          fetch(`${origin}/api/cloudtalk/disposition/internal?call_id=${row.id}&secret=${expectedSecret}`, {
            method: "POST",
          }).catch(() => {});
        }
      }
    } else if (eventType.startsWith("sms.") || eventType.startsWith("message.") || eventType.includes("message")) {
      const dir = (payload.type || payload.direction || "").toLowerCase().includes("in") || eventType.includes("received")
        ? "inbound" : "outbound";
      const from = payload.number_from || payload.from;
      const to   = payload.number_to   || payload.to;
      const body = payload.text || payload.body || payload.message;
      const leadId = await matchLeadId([from, to]);
      const agentId = await matchAgentId(payload.agent_id);

      await supa.from("sms_messages").upsert(
        {
          org_id: ORG_ID,
          lead_id: leadId,
          agent_id: agentId,
          cloudtalk_message_id: messageId ?? null,
          direction: dir,
          from_number: from ?? null,
          to_number: to ?? null,
          body,
          status: dir === "inbound" ? "received" : "sent",
          raw: payload,
        },
        { onConflict: "cloudtalk_message_id" },
      );
    }
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

export async function GET() {
  return NextResponse.json({ ok: true, hint: "POST CloudTalk webhooks here." });
}
