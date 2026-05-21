import { NextResponse } from "next/server";
import { runAiDisposition } from "@/lib/ai-disposition";

export const runtime = "nodejs";

// Internal endpoint — called by the webhook handler when a transcript arrives.
// Auth via the same CLOUDTALK_WEBHOOK_SECRET (no user session).
export async function POST(req: Request) {
  const url = new URL(req.url);
  const provided = url.searchParams.get("secret");
  const expected = process.env.CLOUDTALK_WEBHOOK_SECRET;
  if (!expected || provided !== expected) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const callId = url.searchParams.get("call_id");
  if (!callId) return NextResponse.json({ ok: false, error: "call_id required" }, { status: 400 });

  const result = await runAiDisposition(callId);
  return NextResponse.json(result);
}
