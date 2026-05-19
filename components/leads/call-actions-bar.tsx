"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { Sparkles, Headphones } from "lucide-react";
import { toast } from "sonner";

type Lead = { id: string; phone: string | null };
type Call = {
  id: string; lead_id: string | null; cloudtalk_call_uuid: string | null;
  status: string | null; direction: string; ai_summary?: string | null;
  ai_suggested_disposition?: string | null; ai_suggested_next_step?: string | null;
};

/**
 * Power tools that surface during/after an active call: AI auto-disposition
 * and admin whisper. The component finds the most recent call for the lead
 * (live via realtime), then enables the right buttons.
 */
export function CallActionsBar({ lead, isAdmin }: { lead: Lead; isAdmin?: boolean }) {
  const [latestCall, setLatestCall] = React.useState<Call | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    const supa = createSupabaseBrowserClient();
    const { data } = await supa.from("calls")
      .select("id,lead_id,cloudtalk_call_uuid,status,direction,ai_summary,ai_suggested_disposition,ai_suggested_next_step")
      .eq("lead_id", lead.id)
      .order("started_at", { ascending: false })
      .limit(1);
    setLatestCall((data?.[0] as Call) ?? null);
  }, [lead.id]);

  React.useEffect(() => { refresh(); }, [refresh]);

  useRealtimeTable<Call>("calls", (row) => {
    if (row.lead_id === lead.id) refresh();
  }, `lead_id=eq.${lead.id}`);

  const runAi = async () => {
    if (!latestCall) { toast.error("No call to summarize yet"); return; }
    setBusy("ai");
    try {
      const res = await fetch("/api/cloudtalk/disposition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ call_id: latestCall.id }),
      });
      const body = await res.json();
      if (!res.ok || !body?.ok) throw new Error(body?.error || "AI failed");
      toast.success("AI summary saved", {
        description: `${body.disposition ?? ""} — ${body.next_step ?? ""}`.trim(),
      });
      refresh();
    } catch (err: any) {
      toast.error(err?.message ?? "AI failed");
    } finally { setBusy(null); }
  };

  const whisper = async () => {
    if (!latestCall?.cloudtalk_call_uuid) { toast.error("No active call to whisper into"); return; }
    setBusy("whisper");
    try {
      const res = await fetch("/api/cloudtalk/whisper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ call_uuid: latestCall.cloudtalk_call_uuid }),
      });
      const body = await res.json();
      if (!res.ok || !body?.ok) throw new Error(body?.error || "Whisper failed");
      toast.success("Connected to call (whisper mode)");
    } catch (err: any) {
      toast.error(err?.message ?? "Whisper failed");
    } finally { setBusy(null); }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" variant="outline" onClick={runAi} disabled={busy === "ai" || !latestCall}>
        <Sparkles className="h-3.5 w-3.5 mr-1" />
        {busy === "ai" ? "Summarizing…" : "AI disposition"}
      </Button>

      {isAdmin && (
        <Button size="sm" variant="outline" onClick={whisper} disabled={busy === "whisper" || !latestCall}>
          <Headphones className="h-3.5 w-3.5 mr-1" /> Whisper
        </Button>
      )}

      {latestCall?.ai_summary && (
        <div className="basis-full mt-2 rounded-md bg-muted/40 p-2 text-xs leading-relaxed">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">AI summary</div>
          <div>{latestCall.ai_summary}</div>
          {latestCall.ai_suggested_disposition && (
            <div className="mt-1 text-[10px] text-muted-foreground">
              <span className="font-semibold">Suggested:</span> {latestCall.ai_suggested_disposition}
              {latestCall.ai_suggested_next_step && ` · ${latestCall.ai_suggested_next_step}`}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
