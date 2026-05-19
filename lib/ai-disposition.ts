// Shared AI-disposition logic used by both the user-triggered route and the
// webhook-triggered internal route. Server-only.

import { createSupabaseServiceClient } from "@/lib/supabase/service";

const MODEL = "claude-haiku-4-5-20251001";

const SYSTEM_PROMPT = `You are a sales-call disposition assistant for a cold-calling CRM.
Given a call transcript (or, if no transcript, the raw call metadata), output STRICT JSON:
{
  "summary": "<= 2 sentences, key info only",
  "disposition": one of "Answered" | "Voicemail" | "No Answer" | "Callback Requested" | "Not Interested" | "Wrong Number" | "Qualified",
  "next_step": "<= 1 sentence, concrete action",
  "conversation_built": true | false
}
"conversation_built" = true ONLY if a real two-way exchange with the actual decision-maker happened
(more than a gatekeeper, more than 'hello?', some discovery / interest / objection / commitment).
Voicemail, no-answer, hangup, wrong number, gatekeeper-only = false.
No prose, no markdown, just JSON.`;

export type AiDispositionResult = {
  ok: boolean;
  error?: string;
  summary?: string;
  disposition?: string;
  next_step?: string;
  conversation_built?: boolean;
};

export async function runAiDisposition(callId: string): Promise<AiDispositionResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { ok: false, error: "ANTHROPIC_API_KEY missing" };

  const svc = createSupabaseServiceClient();
  const { data: call } = await svc.from("calls").select("*").eq("id", callId).single();
  if (!call) return { ok: false, error: "call not found" };

  const context = call.transcript?.trim()
    ? `Transcript:\n${call.transcript}`
    : `No transcript. Metadata:\n${JSON.stringify(
        { direction: call.direction, duration: call.duration_seconds, status: call.status, recording: !!call.recording_url, raw: call.raw },
        null, 2)}`;

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 500,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: context }],
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    return { ok: false, error: `Anthropic ${res.status}: ${text.slice(0, 200)}` };
  }
  const data = await res.json();
  const text: string = data.content?.[0]?.text ?? "";
  let parsed: any = {};
  try {
    const cleaned = text.replace(/^```json\s*|\s*```$/g, "").trim();
    parsed = JSON.parse(cleaned);
  } catch {
    return { ok: false, error: "AI returned non-JSON" };
  }

  await svc.from("calls").update({
    ai_summary: parsed.summary ?? null,
    ai_suggested_disposition: parsed.disposition ?? null,
    ai_suggested_next_step: parsed.next_step ?? null,
    conversation_built: parsed.conversation_built ?? null,
  }).eq("id", callId);

  return { ok: true, ...parsed };
}
