"use client";
import * as React from "react";
import Link from "next/link";
import { useRealtimeTable } from "@/lib/realtime";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Phone, X, ArrowRight, History } from "lucide-react";
import { playChime } from "@/lib/sound";
import { cn, formatPhone } from "@/lib/utils";

type Lead = { id: string; name: string; company: string | null; phone: string | null; status: string; temperature: string; auto_created_at: string | null };

type IncomingCall = {
  id: string;
  cloudtalk_call_uuid: string;
  from_number: string | null;
  lead_id: string | null;
  status: string;
  direction: string;
};

/**
 * Listens for inbound CloudTalk calls (status='ringing', direction='inbound')
 * via Supabase Realtime, then pops a sticky in-app card with the matched
 * lead's name + recent history. Plays a chime once per call.
 */
export function IncomingCallToast() {
  const [incoming, setIncoming] = React.useState<{ call: IncomingCall; lead: Lead | null } | null>(null);
  const seenRef = React.useRef<Set<string>>(new Set());

  const handle = React.useCallback(async (call: IncomingCall) => {
    if (!call || call.direction !== "inbound") return;
    if (!["ringing", "answered"].includes(String(call.status))) return;
    if (seenRef.current.has(call.cloudtalk_call_uuid)) return;
    seenRef.current.add(call.cloudtalk_call_uuid);

    let lead: Lead | null = null;
    if (call.lead_id) {
      const supa = createSupabaseBrowserClient();
      const { data } = await supa.from("leads").select("id,name,company,phone,status,temperature,auto_created_at").eq("id", call.lead_id).single();
      lead = data as Lead | null;
    }
    setIncoming({ call, lead });
    try { playChime("notification"); } catch {}
    toast.info(lead ? `Incoming call from ${lead.name}` : `Incoming call from ${formatPhone(call.from_number)}`, {
      duration: 30000,
      icon: <Phone className="h-4 w-4" />,
    });
  }, []);

  useRealtimeTable<IncomingCall>("calls", (row, evt) => {
    if (evt !== "INSERT" && evt !== "UPDATE") return;
    handle(row);
  });

  if (!incoming) return null;
  const { call, lead } = incoming;

  return (
    <div className="fixed top-4 right-4 z-50 w-[360px] rounded-xl border bg-card shadow-2xl overflow-hidden animate-in slide-in-from-top-2">
      <div className="px-4 py-3 bg-gradient-to-r from-emerald-500/15 to-emerald-500/5 border-b flex items-center gap-2">
        <span className="relative flex h-2.5 w-2.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
        </span>
        <span className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">Incoming call</span>
        <Button size="icon" variant="ghost" className="h-7 w-7 ml-auto" onClick={() => setIncoming(null)}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="p-4">
        <div className="text-lg font-bold flex items-center gap-2">
          {lead?.name ?? "Unknown caller"}
          {lead?.auto_created_at && (
            <span className="text-[10px] rounded px-1.5 py-0.5 bg-amber-500/15 text-amber-600 uppercase tracking-wider">
              New · auto
            </span>
          )}
        </div>
        <div className="text-xs text-muted-foreground">
          {lead?.company ?? "Not in CRM"} · <span className="font-mono">{formatPhone(call.from_number)}</span>
        </div>
        {lead?.auto_created_at && (
          <div className="mt-2 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-400 px-2 py-1.5 text-[11px]">
            This number didn't match an existing lead — Helio auto-created a placeholder. Add their name/company after the call.
          </div>
        )}
        {lead && (
          <div className="mt-3 flex items-center gap-2 text-xs">
            <span className={cn("rounded px-1.5 py-0.5",
              lead.temperature === "Hot" && "bg-red-500/15 text-red-600",
              lead.temperature === "Warm" && "bg-amber-500/15 text-amber-600",
              lead.temperature === "Cold" && "bg-sky-500/15 text-sky-600",
            )}>{lead.temperature}</span>
            <span className="rounded px-1.5 py-0.5 bg-muted">{lead.status}</span>
          </div>
        )}
        <div className="mt-4 flex gap-2">
          {lead && (
            <Button size="sm" asChild className="flex-1">
              <Link href={`/leads/${lead.id}`} onClick={() => setIncoming(null)}>
                Open lead <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Link>
            </Button>
          )}
          <Button size="sm" variant="outline" asChild>
            <Link href="/call-mode" onClick={() => setIncoming(null)}>
              <History className="h-3.5 w-3.5 mr-1" /> Call mode
            </Link>
          </Button>
        </div>
        <p className="mt-3 text-[10px] text-muted-foreground">
          Pick up in the CloudTalk Phone panel (bottom right) to answer.
        </p>
      </div>
    </div>
  );
}
