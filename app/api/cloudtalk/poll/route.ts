import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { listCalls, isCloudTalkConfigured } from "@/lib/cloudtalk";

export const runtime = "nodejs";
// Vercel Cron will hit this every minute. Acts as a fallback if CloudTalk webhooks
// aren't configured (or are missed). Idempotent — upserts on cloudtalk_call_uuid.

// TODO multi-tenant: resolve org from the polled agent_id once we onboard a
// second org. For now the daily poll attributes all calls to the first org.
const ORG_ID = "00000000-0000-0000-0000-000000000001";

function normalizePhone(p: string | null | undefined) {
  if (!p) return null;
  const digits = p.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

async function findOrCreateLead(
  supa: ReturnType<typeof createSupabaseServiceClient>,
  ctCall: any,
): Promise<{ leadId: string | null; created: boolean }> {
  const direction = (ctCall.type || "").toLowerCase().includes("in") ? "inbound" : "outbound";
  const counterparty = ctCall.external_number;
  const normalized = normalizePhone(counterparty);
  if (!normalized) return { leadId: null, created: false };

  const { data: existing } = await supa
    .from("leads")
    .select("id")
    .eq("phone_normalized", normalized)
    .limit(1);
  if (existing?.[0]) return { leadId: existing[0].id, created: false };

  // Only auto-create on INBOUND from unknown caller (we don't want outbound
  // dialing to spawn duplicate leads if a lead row hasn't been imported yet).
  if (direction !== "inbound") return { leadId: null, created: false };

  const { data: inserted } = await supa
    .from("leads")
    .insert({
      org_id: ORG_ID,
      name: `Inbound caller ${counterparty}`,
      phone: counterparty,
      source: "Inbound caller (auto)",
      status: "New" as any,
      temperature: "Warm" as any,
      auto_created_at: new Date().toISOString(),
      auto_created_source: "cloudtalk_inbound",
    })
    .select("id")
    .single();
  return { leadId: inserted?.id ?? null, created: !!inserted };
}

function statusFor(c: any): string {
  const s = (c.status || "").toLowerCase();
  if (s.includes("answer")) return "answered";
  if (s.includes("voicemail")) return "voicemail";
  if (s.includes("miss") || s.includes("no_answer") || s.includes("no answer")) return "missed";
  if (s.includes("end") || s.includes("complete")) return "ended";
  if (s.includes("fail") || s.includes("busy")) return "failed";
  return s || "ended";
}

export async function GET(req: Request) {
  if (!isCloudTalkConfigured()) {
    return NextResponse.json({ ok: false, error: "CloudTalk not configured" }, { status: 503 });
  }

  // Lock the endpoint down: must come from Vercel Cron OR present the secret.
  // If neither matches, reject. This holds even when no secret is set —
  // only the Vercel-injected cron header can pass.
  const url = new URL(req.url);
  const provided = url.searchParams.get("secret") || req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const expected = process.env.CLOUDTALK_WEBHOOK_SECRET;
  const isVercelCron = req.headers.get("x-vercel-cron") === "1";
  const secretMatches = !!expected && provided === expected;
  if (!isVercelCron && !secretMatches) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const supa = createSupabaseServiceClient();

  // Pull the last synced cursor; default to 24h ago on a cold start.
  const { data: stateRow } = await supa.from("cloudtalk_sync_state").select("*").eq("id", true).single();
  const since = stateRow?.last_synced_started_at
    ? new Date(stateRow.last_synced_started_at)
    : new Date(Date.now() - 24 * 3600 * 1000);

  let synced = 0;
  let newestSeen = since;
  let createdLeads = 0;

  try {
    const calls = await listCalls({ since: since.toISOString().slice(0, 10).replace("T", " "), limit: 100 });
    for (const c of calls) {
      const started = c.started_at ? new Date(c.started_at) : null;
      if (started && started <= since) continue; // already synced
      if (started && started > newestSeen) newestSeen = started;

      const direction = (c.type || "").toLowerCase().includes("in") ? "inbound" : "outbound";
      const { leadId, created } = await findOrCreateLead(supa, c);
      if (created) createdLeads++;

      // Match agent by cloudtalk_agent_id
      let agentId: string | null = null;
      if (c.agent_id) {
        const { data } = await supa.from("profiles").select("id").eq("cloudtalk_agent_id", String(c.agent_id)).limit(1);
        agentId = data?.[0]?.id ?? null;
      }

      const fromNumber = direction === "inbound" ? c.external_number : (c.internal_number ?? null);
      const toNumber   = direction === "inbound" ? (c.internal_number ?? null) : c.external_number;

      await supa.from("calls").upsert(
        {
          org_id: ORG_ID,
          lead_id: leadId,
          agent_id: agentId,
          cloudtalk_call_uuid: c.call_uuid,
          cloudtalk_agent_id: c.agent_id ? String(c.agent_id) : null,
          direction,
          from_number: fromNumber,
          to_number: toNumber,
          status: statusFor(c),
          duration_seconds: c.talking_time ?? 0,
          started_at: c.started_at,
          ended_at: c.ended_at ?? null,
          raw: c as any,
        },
        { onConflict: "cloudtalk_call_uuid" },
      );
      synced++;

      // Missed inbound → enqueue recurring follow-up
      if (statusFor(c) === "missed" && direction === "inbound" && leadId) {
        await supa.from("missed_call_followups").upsert(
          { lead_id: leadId, org_id: ORG_ID, agent_id: agentId, raw: c as any },
          { onConflict: "lead_id" },
        );
      }
    }

    await supa.from("cloudtalk_sync_state").update({
      last_synced_started_at: newestSeen.toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", true);

    return NextResponse.json({ ok: true, synced, created_leads: createdLeads, cursor: newestSeen.toISOString() });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || "sync failed" }, { status: 502 });
  }
}
