"use client";
import * as React from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn, formatPhone, relativeTime } from "@/lib/utils";
import { Send, MessageSquare } from "lucide-react";
import { toast } from "sonner";

type Sms = {
  id: string;
  lead_id: string | null;
  direction: "inbound" | "outbound" | string;
  from_number: string | null;
  to_number: string | null;
  body: string | null;
  status: string | null;
  created_at: string | null;
};

export function SmsThread({ leadId, leadPhone }: { leadId: string; leadPhone: string | null | undefined }) {
  const [messages, setMessages] = React.useState<Sms[]>([]);
  const [draft, setDraft] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const scrollerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const supa = createSupabaseBrowserClient();
      const { data } = await supa
        .from("sms_messages")
        .select("*")
        .eq("lead_id", leadId)
        .order("created_at", { ascending: true })
        .limit(200);
      if (!cancelled) setMessages((data as Sms[]) ?? []);
    })();
    return () => { cancelled = true; };
  }, [leadId]);

  useRealtimeTable<Sms>("sms_messages", (row, evt) => {
    if (evt === "DELETE") {
      setMessages((xs) => xs.filter((m) => m.id !== row.id));
      return;
    }
    if (row.lead_id !== leadId) return;
    setMessages((xs) => {
      const i = xs.findIndex((m) => m.id === row.id);
      if (i === -1) return [...xs, row];
      const copy = xs.slice();
      copy[i] = row;
      return copy;
    });
  }, `lead_id=eq.${leadId}`);

  React.useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight });
  }, [messages.length]);

  const send = async () => {
    if (!draft.trim()) return;
    if (!leadPhone) { toast.error("No phone number on this lead"); return; }
    setSending(true);
    try {
      const res = await fetch("/api/cloudtalk/sms/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lead_id: leadId, to: leadPhone, body: draft.trim() }),
      });
      const body = await res.json();
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      setDraft("");
      toast.success("Sent");
    } catch (err: any) {
      toast.error("Failed to send", { description: err?.message });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-[360px] border rounded-md bg-card">
      <div className="px-3 py-2 border-b flex items-center gap-2 text-xs font-medium">
        <MessageSquare className="h-3.5 w-3.5" /> SMS thread
        {leadPhone && <span className="ml-auto font-mono text-muted-foreground">{formatPhone(leadPhone)}</span>}
      </div>
      <div ref={scrollerRef} className="flex-1 overflow-y-auto p-3 space-y-2">
        {messages.length === 0 && (
          <div className="text-center text-xs text-muted-foreground py-8">No messages yet.</div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={cn("max-w-[80%] rounded-lg px-3 py-2 text-sm leading-snug",
            m.direction === "outbound" ? "ml-auto bg-primary text-primary-foreground" : "bg-muted")}>
            <div>{m.body}</div>
            <div className={cn("mt-1 text-[10px]",
              m.direction === "outbound" ? "text-primary-foreground/70" : "text-muted-foreground")}>
              {relativeTime(m.created_at || new Date().toISOString())}
              {m.direction === "outbound" && m.status && ` · ${m.status}`}
            </div>
          </div>
        ))}
      </div>
      <div className="p-2 border-t flex gap-2">
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={leadPhone ? "Type a text…" : "No phone on lead"}
          disabled={!leadPhone || sending}
          rows={2}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
          className="resize-none text-sm"
        />
        <Button onClick={send} disabled={!leadPhone || !draft.trim() || sending} className="self-end">
          {sending ? "…" : <><Send className="h-4 w-4 mr-1" /> Send</>}
        </Button>
      </div>
    </div>
  );
}
