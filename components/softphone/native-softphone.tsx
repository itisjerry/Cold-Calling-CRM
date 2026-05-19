"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { SoftphoneClient, type CallState } from "@/lib/softphone/sip-client";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { Phone, PhoneOff, PhoneIncoming, Mic, Delete } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Native browser softphone (Depth 2 scaffold).
 *
 * Gated behind NEXT_PUBLIC_SOFTPHONE_ENABLED=true. When enabled, replaces the
 * CloudTalk iframe with our own dialer running over SIP over WebSocket to
 * CloudTalk's SIP trunk.
 *
 * Required env:
 *   NEXT_PUBLIC_SOFTPHONE_ENABLED=true
 *   NEXT_PUBLIC_CLOUDTALK_SIP_WSS=wss://sip.cloudtalk.io:7443
 *   NEXT_PUBLIC_CLOUDTALK_SIP_DOMAIN=cloudtalk.io
 * Required per-user (stored on profiles, encrypted — TODO):
 *   sip_username, sip_password (from CloudTalk → Agents → SIP credentials)
 */
export function NativeSoftphone() {
  const enabled = process.env.NEXT_PUBLIC_SOFTPHONE_ENABLED === "true";
  const [client, setClient] = React.useState<SoftphoneClient | null>(null);
  const [state, setState] = React.useState<CallState>({ kind: "idle" });
  const [keypad, setKeypad] = React.useState("");
  const audioRef = React.useRef<HTMLAudioElement | null>(null);

  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      const supa = createSupabaseBrowserClient();
      const { data: { user } } = await supa.auth.getUser();
      if (!user || cancelled) return;
      const { data: profile } = await supa
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .single();

      // SIP credentials should live encrypted on profiles. Placeholder: read from env.
      const username = process.env.NEXT_PUBLIC_DEV_SIP_USERNAME;
      const password = process.env.NEXT_PUBLIC_DEV_SIP_PASSWORD;
      const wss = process.env.NEXT_PUBLIC_CLOUDTALK_SIP_WSS;
      const domain = process.env.NEXT_PUBLIC_CLOUDTALK_SIP_DOMAIN;
      if (!username || !password || !wss || !domain) {
        setState({ kind: "error", message: "Set NEXT_PUBLIC_CLOUDTALK_SIP_WSS + SIP_DOMAIN + DEV_SIP_USERNAME + DEV_SIP_PASSWORD" });
        return;
      }

      const sp = new SoftphoneClient(
        { wssServer: wss, sipDomain: domain, username, password, displayName: profile?.full_name ?? undefined },
        {
          onState: setState,
          onRemoteAudio: (stream) => {
            if (audioRef.current) {
              audioRef.current.srcObject = stream;
              audioRef.current.play().catch(() => { /* user gesture needed */ });
            }
          },
        },
      );
      try {
        await sp.connect();
        if (!cancelled) setClient(sp);
      } catch (e: any) {
        setState({ kind: "error", message: e?.message ?? "Failed to register with SIP" });
      }
    })();
    return () => { cancelled = true; client?.disconnect(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  if (!enabled) return null;

  const status = state.kind;
  const incoming = state.kind === "inbound-ringing";
  const inCall = state.kind === "in-call";

  return (
    <div className="fixed bottom-4 right-4 z-40 w-80 rounded-xl border bg-card shadow-2xl overflow-hidden">
      <audio ref={audioRef} autoPlay />
      <div className="px-3 py-2 border-b bg-muted/40 text-xs font-medium flex items-center gap-2">
        <Phone className="h-3.5 w-3.5" />
        Helio Softphone
        <span className={cn("ml-auto h-2 w-2 rounded-full",
          status === "registered" || status === "in-call" || status === "outbound-ringing" || status === "inbound-ringing"
            ? "bg-emerald-500" : status === "error" ? "bg-rose-500" : "bg-amber-500"
        )} />
      </div>

      <div className="p-3 space-y-3">
        {state.kind === "error" && (
          <div className="text-xs text-rose-600 bg-rose-500/10 rounded p-2">{state.message}</div>
        )}
        {state.kind === "registering" && (
          <div className="text-xs text-muted-foreground">Registering…</div>
        )}
        {state.kind === "registered" && (
          <>
            <input
              type="text"
              value={keypad}
              onChange={(e) => setKeypad(e.target.value.replace(/[^\d+*#]/g, ""))}
              placeholder="+1 …"
              className="w-full px-3 py-2 text-lg font-mono text-center rounded-md border bg-background"
            />
            <div className="grid grid-cols-3 gap-1.5">
              {["1","2","3","4","5","6","7","8","9","*","0","#"].map((d) => (
                <button key={d}
                  onClick={() => setKeypad(keypad + d)}
                  className="h-10 rounded-md border hover:bg-accent text-base font-mono">{d}</button>
              ))}
            </div>
            <div className="flex gap-2">
              <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700" onClick={() => client?.dial(keypad)} disabled={!keypad}>
                <Phone className="h-4 w-4 mr-1.5" /> Call
              </Button>
              <Button variant="outline" onClick={() => setKeypad(keypad.slice(0, -1))}>
                <Delete className="h-4 w-4" />
              </Button>
            </div>
          </>
        )}
        {incoming && state.kind === "inbound-ringing" && (
          <div className="space-y-2">
            <div className="text-center">
              <PhoneIncoming className="h-8 w-8 mx-auto text-emerald-500 animate-pulse" />
              <div className="text-sm font-semibold mt-1">Incoming call</div>
              <div className="text-xs font-mono text-muted-foreground">{state.from}</div>
            </div>
            <div className="flex gap-2">
              <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700" onClick={() => client?.answer()}>Answer</Button>
              <Button variant="destructive" className="flex-1" onClick={() => client?.hangup()}>Decline</Button>
            </div>
          </div>
        )}
        {state.kind === "outbound-ringing" && (
          <div className="text-center space-y-2">
            <Phone className="h-8 w-8 mx-auto animate-pulse text-primary" />
            <div className="text-sm">Ringing {state.to}…</div>
            <Button variant="destructive" className="w-full" onClick={() => client?.hangup()}>Cancel</Button>
          </div>
        )}
        {inCall && state.kind === "in-call" && (
          <div className="space-y-2 text-center">
            <Mic className="h-7 w-7 mx-auto text-emerald-500" />
            <div className="text-sm font-semibold">{state.remote}</div>
            <Button variant="destructive" className="w-full" onClick={() => client?.hangup()}>
              <PhoneOff className="h-4 w-4 mr-1.5" /> Hang up
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
