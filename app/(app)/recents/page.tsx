"use client";
import * as React from "react";
import Link from "next/link";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { RecordingPlayer } from "@/components/leads/recording-player";
import { useStore, useCurrentUser, useIsAdmin } from "@/lib/store";
import { cn, formatPhone, relativeTime } from "@/lib/utils";
import {
  Phone, PhoneIncoming, PhoneOutgoing, PhoneMissed, MessageSquare, Sparkles, Headphones,
  Clock, ArrowRight, Search, CheckCircle2, Voicemail,
} from "lucide-react";

type CallRow = {
  id: string;
  lead_id: string | null;
  agent_id: string | null;
  cloudtalk_call_uuid: string | null;
  direction: "inbound" | "outbound" | string;
  from_number: string | null;
  to_number: string | null;
  status: string | null;
  duration_seconds: number | null;
  recording_url: string | null;
  transcript: string | null;
  ai_summary: string | null;
  ai_suggested_disposition: string | null;
  ai_suggested_next_step: string | null;
  started_at: string | null;
};

type Sms = {
  id: string; lead_id: string | null; agent_id: string | null; direction: string;
  body: string | null; from_number: string | null; to_number: string | null;
  created_at: string | null;
};

type LeadLite = { id: string; name: string; company: string | null };

const PAGE = 80;

export default function RecentsPage() {
  const isAdmin = useIsAdmin();
  const me = useCurrentUser();
  const localLeads = useStore((s) => s.leads);

  // For agents we scope to leads they own (matches the rest of the UI's "mine" semantics).
  const myLeadIds = React.useMemo(() => {
    if (!me) return [] as string[];
    return localLeads.filter((l) => l.owner_id === me.id).map((l) => l.id);
  }, [localLeads, me]);

  const [tab, setTab] = React.useState<"all" | "inbound" | "outbound" | "missed" | "sms">("all");
  const [calls, setCalls] = React.useState<CallRow[]>([]);
  const [smsRows, setSmsRows] = React.useState<Sms[]>([]);
  const [leadsMap, setLeadsMap] = React.useState<Record<string, LeadLite>>({});
  const [q, setQ] = React.useState("");

  const supa = React.useMemo(() => createSupabaseBrowserClient(), []);

  const refresh = React.useCallback(async () => {
    let callsQ = supa.from("calls").select("*").order("started_at", { ascending: false }).limit(PAGE);
    let smsQ   = supa.from("sms_messages").select("*").order("created_at", { ascending: false }).limit(PAGE);

    // Non-admins: restrict to their own leads OR calls they personally placed.
    if (!isAdmin && me?.id) {
      if (myLeadIds.length) {
        callsQ = callsQ.or(`agent_id.eq.${me.id},lead_id.in.(${myLeadIds.join(",")})`);
        smsQ   = smsQ.or(`agent_id.eq.${me.id},lead_id.in.(${myLeadIds.join(",")})`);
      } else {
        callsQ = callsQ.eq("agent_id", me.id);
        smsQ   = smsQ.eq("agent_id", me.id);
      }
    }

    const [{ data: callsData }, { data: smsData }] = await Promise.all([callsQ, smsQ]);
    setCalls((callsData as CallRow[]) ?? []);
    setSmsRows((smsData as Sms[]) ?? []);

    const leadIds = Array.from(
      new Set([...(callsData ?? []), ...(smsData ?? [])].map((r: any) => r.lead_id).filter(Boolean)),
    );
    if (leadIds.length) {
      const { data: leadsData } = await supa.from("leads").select("id,name,company").in("id", leadIds);
      const map: Record<string, LeadLite> = {};
      (leadsData as LeadLite[] ?? []).forEach((l) => { map[l.id] = l; });
      setLeadsMap(map);
    } else {
      setLeadsMap({});
    }
  }, [supa, isAdmin, me?.id, myLeadIds]);

  React.useEffect(() => { refresh(); }, [refresh]);

  const passesScope = React.useCallback(
    (row: { lead_id: string | null; agent_id: string | null }) => {
      if (isAdmin) return true;
      if (!me?.id) return false;
      if (row.agent_id === me.id) return true;
      if (row.lead_id && myLeadIds.includes(row.lead_id)) return true;
      return false;
    },
    [isAdmin, me?.id, myLeadIds],
  );

  useRealtimeTable<CallRow>("calls", (row, evt) => {
    if (!passesScope(row)) return;
    if (evt === "DELETE") return setCalls((xs) => xs.filter((c) => c.id !== row.id));
    setCalls((xs) => {
      const i = xs.findIndex((c) => c.id === row.id);
      if (i === -1) return [row, ...xs];
      const copy = xs.slice(); copy[i] = row; return copy;
    });
  });

  useRealtimeTable<Sms>("sms_messages", (row, evt) => {
    if (!passesScope(row)) return;
    if (evt === "DELETE") return setSmsRows((xs) => xs.filter((s) => s.id !== row.id));
    setSmsRows((xs) => {
      const i = xs.findIndex((s) => s.id === row.id);
      if (i === -1) return [row, ...xs];
      const copy = xs.slice(); copy[i] = row; return copy;
    });
  });

  const filteredCalls = React.useMemo(() => {
    let xs = calls;
    if (tab === "inbound") xs = xs.filter((c) => c.direction === "inbound");
    else if (tab === "outbound") xs = xs.filter((c) => c.direction === "outbound");
    else if (tab === "missed") xs = xs.filter((c) => c.status === "missed");
    if (q.trim()) {
      const needle = q.toLowerCase();
      xs = xs.filter((c) =>
        (c.from_number || "").includes(needle) ||
        (c.to_number || "").includes(needle) ||
        leadsMap[c.lead_id ?? ""]?.name?.toLowerCase().includes(needle) ||
        leadsMap[c.lead_id ?? ""]?.company?.toLowerCase().includes(needle)
      );
    }
    return xs;
  }, [calls, tab, q, leadsMap]);

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const callsToday = calls.filter((c) => c.started_at && new Date(c.started_at) >= today);
  const inboundToday  = callsToday.filter((c) => c.direction === "inbound").length;
  const outboundToday = callsToday.filter((c) => c.direction === "outbound").length;
  const answeredToday = callsToday.filter((c) => c.status === "answered" || (c.duration_seconds ?? 0) > 0).length;
  const voicemailToday = callsToday.filter((c) => c.status === "voicemail").length;
  const missedToday    = callsToday.filter((c) => c.status === "missed").length;
  const talkSecToday   = callsToday.reduce((acc, c) => acc + (c.duration_seconds ?? 0), 0);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
          <Phone className="h-5 w-5" /> Recents
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground mt-1">
          {isAdmin
            ? "All calls and SMS across the workspace — auto-updated from CloudTalk."
            : "Calls and SMS on your leads — including any you dial directly from CloudTalk."}
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <KPI label="Today"     value={callsToday.length}                      icon={Phone} />
        <KPI label="Answered"  value={answeredToday}                          icon={CheckCircle2} accent="emerald" />
        <KPI label="Voicemail" value={voicemailToday}                         icon={Voicemail}    accent="amber" />
        <KPI label="Missed"    value={missedToday}                            icon={PhoneMissed}  accent="rose" />
        <KPI label="Inbound"   value={inboundToday}                           icon={PhoneIncoming} accent="emerald" />
        <KPI label="Talk time" value={`${Math.floor(talkSecToday / 60)}m`}    icon={Clock} />
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="inline-flex rounded-md border bg-card p-0.5">
          {(["all", "inbound", "outbound", "missed", "sms"] as const).map((t) => (
            <button key={t}
              onClick={() => setTab(t)}
              className={cn(
                "px-3 py-1.5 text-xs font-medium rounded capitalize transition-colors",
                tab === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
              )}>{t}</button>
          ))}
        </div>
        <div className="relative ml-auto w-full sm:w-72">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by number, lead…"
            className="pl-8 h-9 text-sm"
          />
        </div>
      </div>

      {tab !== "sms" ? (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-t border-b text-xs text-muted-foreground">
                  <th className="text-left p-3 font-medium">When</th>
                  <th className="text-left p-3 font-medium">Direction</th>
                  <th className="text-left p-3 font-medium">Lead</th>
                  <th className="text-left p-3 font-medium">Number</th>
                  <th className="text-left p-3 font-medium">Duration</th>
                  <th className="text-left p-3 font-medium">Status</th>
                  <th className="text-left p-3 font-medium">Recording / AI</th>
                </tr>
              </thead>
              <tbody>
                {filteredCalls.length === 0 && (
                  <tr><td colSpan={7} className="text-center text-muted-foreground py-10 text-sm">No calls yet.</td></tr>
                )}
                {filteredCalls.map((c) => {
                  const lead = c.lead_id ? leadsMap[c.lead_id] : null;
                  const otherNumber = c.direction === "inbound" ? c.from_number : c.to_number;
                  return (
                    <tr key={c.id} className="border-b align-top hover:bg-accent/40">
                      <td className="p-3 whitespace-nowrap text-xs text-muted-foreground">
                        {c.started_at ? relativeTime(c.started_at) : "—"}
                      </td>
                      <td className="p-3">
                        <Badge variant="outline" className={cn(
                          c.direction === "inbound" && "border-emerald-500/30 text-emerald-600",
                          c.direction === "outbound" && "border-indigo-500/30 text-indigo-600",
                        )}>
                          {c.direction === "inbound" ? <PhoneIncoming className="h-3 w-3 mr-1" /> : <PhoneOutgoing className="h-3 w-3 mr-1" />}
                          {c.direction}
                        </Badge>
                      </td>
                      <td className="p-3">
                        {lead ? (
                          <Link href={`/leads/${lead.id}`} className="hover:text-primary">
                            <div className="font-medium">{lead.name}</div>
                            <div className="text-[11px] text-muted-foreground">{lead.company ?? ""}</div>
                          </Link>
                        ) : <span className="text-xs text-muted-foreground">Unknown</span>}
                      </td>
                      <td className="p-3 font-mono text-xs">{formatPhone(otherNumber)}</td>
                      <td className="p-3 font-mono text-xs">
                        {c.duration_seconds ? `${Math.floor(c.duration_seconds / 60)}m ${c.duration_seconds % 60}s` : "—"}
                      </td>
                      <td className="p-3">
                        <Badge variant="outline" className={cn(
                          c.status === "missed" && "border-rose-500/30 text-rose-600",
                          c.status === "answered" && "border-emerald-500/30 text-emerald-600",
                          c.status === "ended" && "border-zinc-300 text-muted-foreground",
                          c.status === "ringing" && "border-amber-500/30 text-amber-600",
                        )}>
                          {c.status ?? "—"}
                        </Badge>
                      </td>
                      <td className="p-3 max-w-sm">
                        {c.recording_url && <div className="mb-1"><RecordingPlayer url={c.recording_url} durationSec={c.duration_seconds} /></div>}
                        {c.ai_summary && (
                          <div className="text-[11px] leading-snug">
                            <span className="inline-flex items-center gap-0.5 text-primary"><Sparkles className="h-3 w-3" /> </span>
                            {c.ai_summary}
                            {c.ai_suggested_disposition && (
                              <span className="block text-[10px] text-muted-foreground mt-0.5">
                                <Headphones className="h-2.5 w-2.5 inline mr-0.5" />
                                {c.ai_suggested_disposition}{c.ai_suggested_next_step ? ` · ${c.ai_suggested_next_step}` : ""}
                              </span>
                            )}
                          </div>
                        )}
                        {!c.recording_url && !c.ai_summary && <span className="text-xs text-muted-foreground">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-1.5"><MessageSquare className="h-4 w-4" /> Recent SMS</CardTitle></CardHeader>
          <div className="divide-y">
            {smsRows.length === 0 && <div className="p-8 text-center text-muted-foreground text-sm">No SMS yet.</div>}
            {smsRows.map((s) => {
              const lead = s.lead_id ? leadsMap[s.lead_id] : null;
              const other = s.direction === "inbound" ? s.from_number : s.to_number;
              return (
                <div key={s.id} className="p-3 flex items-start gap-3 text-sm">
                  <Badge variant="outline" className={cn(
                    s.direction === "inbound" && "border-emerald-500/30 text-emerald-600",
                    s.direction === "outbound" && "border-indigo-500/30 text-indigo-600",
                  )}>
                    {s.direction}
                  </Badge>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      {lead ? (
                        <Link href={`/leads/${lead.id}`} className="font-medium hover:text-primary">{lead.name}</Link>
                      ) : <span className="text-muted-foreground">Unknown</span>}
                      <span className="font-mono text-muted-foreground">{formatPhone(other)}</span>
                      <span className="text-muted-foreground ml-auto">{relativeTime(s.created_at ?? new Date().toISOString())}</span>
                    </div>
                    <div className="mt-1 text-sm whitespace-pre-wrap">{s.body}</div>
                  </div>
                  {lead && (
                    <Link href={`/leads/${lead.id}`} className="text-xs text-muted-foreground hover:text-primary inline-flex items-center gap-0.5 shrink-0">
                      Open <ArrowRight className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}

function KPI({ label, value, icon: Icon, accent }: { label: string; value: React.ReactNode; icon: any; accent?: "emerald" | "rose" | "indigo" | "amber" }) {
  return (
    <Card className="p-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground uppercase tracking-wider">{label}</span>
        <Icon className={cn("h-4 w-4 text-muted-foreground",
          accent === "emerald" && "text-emerald-500",
          accent === "rose" && "text-rose-500",
          accent === "indigo" && "text-indigo-500",
          accent === "amber" && "text-amber-500",
        )} />
      </div>
      <div className="text-2xl font-bold tracking-tight mt-0.5">{value}</div>
    </Card>
  );
}
