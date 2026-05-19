// CloudTalk Public API helper — server-only. Never import from a "use client" file.
// Docs: https://support.cloudtalk.io/en/articles/3387853-public-api-documentation

const BASE = "https://my.cloudtalk.io/api";

function authHeader() {
  const id = process.env.CLOUDTALK_API_KEY_ID;
  const secret = process.env.CLOUDTALK_API_SECRET;
  if (!id || !secret) {
    throw new Error(
      "CloudTalk credentials missing — set CLOUDTALK_API_KEY_ID and CLOUDTALK_API_SECRET in .env.local",
    );
  }
  const token = Buffer.from(`${id}:${secret}`).toString("base64");
  return `Basic ${token}`;
}

export function isCloudTalkConfigured() {
  return !!(process.env.CLOUDTALK_API_KEY_ID && process.env.CLOUDTALK_API_SECRET);
}

export function defaultAgentId(): string | null {
  return process.env.CLOUDTALK_DEFAULT_AGENT_ID || null;
}

// CloudTalk requires E.164 ("+<country><subscriber>"). 10-digit US numbers,
// "(555) 123-4567", "555.123.4567", and "+1 555 123 4567" all need to collapse
// to "+15551234567" before /calls/create.json — otherwise the API returns 403.
export function toE164(raw: string, defaultCountry = "1"): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (hasPlus) return `+${digits}`;
  if (digits.length === 10) return `+${defaultCountry}${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  // International number entered without a "+". Trust as-is.
  if (digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return null;
}

type CloudTalkError = { status: number; message: string };

async function ctRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: authHeader(),
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    const err: CloudTalkError = {
      status: res.status,
      message: body?.message || body?.error || `CloudTalk ${res.status}`,
    };
    throw err;
  }
  return body as T;
}

// ===== Agents =====
export type CloudTalkAgent = {
  id: string;
  firstname: string;
  lastname: string;
  email: string;
  extension: string;
  default_number: string;
  availability_status: string;
  associated_numbers?: string[];
};

export async function listAgents(): Promise<CloudTalkAgent[]> {
  const r = await ctRequest<{ responseData: { data: { Agent: CloudTalkAgent }[] } }>(
    "/agents/index.json?limit=200",
  );
  return r.responseData.data.map((d) => d.Agent);
}

// ===== Click-to-call =====
export async function clickToCall(agentId: string, calleeNumber: string) {
  return ctRequest<{ responseData?: { call_uuid?: string }; status?: string }>(
    "/calls/create.json",
    { method: "POST", body: JSON.stringify({ agent_id: Number(agentId), callee_number: calleeNumber.trim() }) },
  );
}

// ===== Call history =====
export type CloudTalkCall = {
  id: string;
  call_uuid: string;
  type: "incoming" | "outgoing" | string;
  status: string;
  agent_id?: string;
  number_id?: string;
  external_number: string;
  internal_number?: string;
  started_at: string;
  ended_at?: string;
  talking_time?: number;
  total_time?: number;
};

export async function listCalls(params: { since?: string; limit?: number } = {}): Promise<CloudTalkCall[]> {
  const qs = new URLSearchParams();
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.since) qs.set("date_from", params.since);
  const r = await ctRequest<{ responseData: { data: { Call: CloudTalkCall }[] } }>(
    `/calls/index.json?${qs.toString()}`,
  );
  return r.responseData.data.map((d) => d.Call);
}

export async function getRecordingUrl(callUuid: string): Promise<string | null> {
  // CloudTalk returns the recording link in the call detail.
  const r = await ctRequest<{ responseData?: { recording?: { url?: string } } }>(
    `/calls/show/${callUuid}.json`,
  );
  return r.responseData?.recording?.url ?? null;
}

// ===== SMS =====
export async function sendSms(input: { agentId: string; toNumber: string; body: string }) {
  return ctRequest<{ responseData?: { message_id?: string }; status?: string }>(
    "/messages/send.json",
    {
      method: "POST",
      body: JSON.stringify({
        agent_id: Number(input.agentId),
        number_to: input.toNumber.trim(),
        text: input.body,
      }),
    },
  );
}

// ===== Admin coaching: whisper into a live call =====
export async function whisperIntoCall(input: { callUuid: string; coachAgentId: string }) {
  return ctRequest<{ status?: string }>("/calls/transfer.json", {
    method: "POST",
    body: JSON.stringify({ call_uuid: input.callUuid, agent_id: Number(input.coachAgentId), mode: "whisper" }),
  });
}

