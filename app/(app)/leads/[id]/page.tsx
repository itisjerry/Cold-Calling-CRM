"use client";
import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { useStore, useIsAdmin } from "@/lib/store";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LocalTime } from "@/components/leads/local-time";
import { QuickLogModal } from "@/components/leads/quick-log-modal";
import { ReasonPickerDialog } from "@/components/leads/reason-picker-dialog";
import { EditLeadDialog } from "@/components/admin/edit-lead-dialog";
import { RECYCLE_REASONS, SERVICE_CATEGORIES, categoryColor } from "@/lib/lead-taxonomy";
import { CallButton } from "@/components/leads/call-button";
import { LeadPhonesBlock } from "@/components/leads/lead-phones-block";
import { SmsThread } from "@/components/leads/sms-thread";
import { RecordingPlayer } from "@/components/leads/recording-player";
import { CallActionsBar } from "@/components/leads/call-actions-bar";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { cn, formatPhone, formatMoney, relativeTime, TEMP_COLORS, STATUS_COLORS } from "@/lib/utils";
import { Phone, Mail, Building, MapPin, Briefcase, ArrowLeft, MessageSquare, Trash2, Star, Pencil } from "lucide-react";
import { toast } from "sonner";

export default function LeadDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const leads = useStore((s) => s.leads);
  const history = useStore((s) => s.history);
  const updateLead = useStore((s) => s.updateLead);
  const deleteLead = useStore((s) => s.deleteLead);
  const addHistory = useStore((s) => s.addHistory);

  const lead = leads.find((l) => l.id === params.id);
  const isAdmin = useIsAdmin();
  const [quickOpen, setQuickOpen] = React.useState(false);
  const [recycleOpen, setRecycleOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [calls, setCalls] = React.useState<any[]>([]);

  // Pull Supabase calls for this lead + subscribe to realtime updates.
  React.useEffect(() => {
    if (!lead) return;
    let cancel = false;
    (async () => {
      const supa = createSupabaseBrowserClient();
      const { data } = await supa.from("calls").select("*").eq("lead_id", lead.id).order("started_at", { ascending: false }).limit(50);
      if (!cancel) setCalls(data ?? []);
    })();
    return () => { cancel = true; };
  }, [lead?.id]);

  useRealtimeTable<any>("calls", (row) => {
    if (!lead || row.lead_id !== lead.id) return;
    setCalls((xs) => {
      const i = xs.findIndex((c) => c.id === row.id);
      if (i === -1) return [row, ...xs];
      const copy = xs.slice(); copy[i] = row; return copy;
    });
  }, lead ? `lead_id=eq.${lead.id}` : undefined);

  if (!lead) {
    return (
      <div className="text-center py-20">
        <p className="text-muted-foreground">Lead not found.</p>
        <Button variant="link" onClick={() => router.push("/leads")}>Back to leads</Button>
      </div>
    );
  }

  const leadHistory = history.filter((h) => h.lead_id === lead.id).sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));

  const saveNote = () => {
    if (!note.trim()) return;
    addHistory({ lead_id: lead.id, type: "note", note });
    updateLead(lead.id, { notes: note });
    setNote("");
    toast.success("Note added");
  };

  // Fall back to the leads list if we landed here directly (no browser history).
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) router.back();
    else router.push("/leads");
  };

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={goBack}><ArrowLeft className="h-4 w-4 mr-1" />Back</Button>

      <div className="grid lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-1">
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle className="text-lg sm:text-xl break-words">{lead.name}</CardTitle>
                <div className="text-sm text-muted-foreground mt-0.5 break-words">{lead.title} · {lead.company}</div>
              </div>
              <Badge className={cn(TEMP_COLORS[lead.temperature], "shrink-0")}>{lead.temperature}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <LeadPhonesBlock lead={lead} canEdit={isAdmin} />
            <div className="flex items-center gap-2 min-w-0"><Mail className="h-4 w-4 text-muted-foreground shrink-0" /><span className="truncate">{lead.email || "—"}</span></div>
            <div className="flex items-center gap-2 min-w-0"><Building className="h-4 w-4 text-muted-foreground shrink-0" /><span className="truncate">{lead.industry || "—"}</span></div>
            <div className="flex items-center gap-2 min-w-0"><MapPin className="h-4 w-4 text-muted-foreground shrink-0" /><LocalTime timezone={lead.timezone} city={lead.city} state={lead.state} compact /></div>
            <div className="flex items-center gap-2 min-w-0"><Briefcase className="h-4 w-4 text-muted-foreground shrink-0" /><span className="truncate">{lead.service_interest || "—"}</span></div>
            <div className="flex items-center gap-2 min-w-0">
              <Star className="h-4 w-4 text-muted-foreground shrink-0" />
              {isAdmin ? (
                <select
                  value={lead.service_category ?? ""}
                  onChange={(e) => updateLead(lead.id, { service_category: e.target.value || null })}
                  className={cn(
                    "rounded-md border px-2 py-0.5 text-xs font-medium",
                    lead.service_category ? categoryColor(lead.service_category) : "border-border bg-muted/30 text-muted-foreground",
                  )}
                >
                  <option value="">— uncategorized</option>
                  {SERVICE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              ) : lead.service_category ? (
                <span className={cn("inline-flex rounded-md border px-2 py-0.5 text-xs font-medium", categoryColor(lead.service_category))}>
                  {lead.service_category}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">— uncategorized</span>
              )}
            </div>
            {lead.sandbox_reason && (
              <div className="rounded-md bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400">
                <span className="font-medium">In Sandbox:</span> {lead.sandbox_reason}
              </div>
            )}
            <div className="pt-3 border-t grid grid-cols-2 gap-3">
              <div><div className="text-xs text-muted-foreground">Status</div><div className={cn("inline-flex mt-1 rounded-md px-2 py-0.5 text-xs font-medium", STATUS_COLORS[lead.status])}>{lead.status}</div></div>
              <div>
                <div className="text-xs text-muted-foreground">Priority</div>
                <div className={cn("inline-flex mt-1 rounded-md border px-2 py-0.5 text-xs font-medium uppercase",
                  lead.priority === "urgent" && "bg-rose-500/15 text-rose-700 border-rose-500/30",
                  lead.priority === "high"   && "bg-amber-500/15 text-amber-700 border-amber-500/30",
                  lead.priority === "normal" && "bg-zinc-500/10 text-zinc-700 border-zinc-300",
                  lead.priority === "low"    && "bg-slate-500/10 text-slate-600 border-slate-300",
                )}>{lead.priority}</div>
              </div>
              <div><div className="text-xs text-muted-foreground">Attempts</div><div className="text-base font-semibold mt-1">{lead.attempts}</div></div>
              <div><div className="text-xs text-muted-foreground">Budget</div><div className="text-sm mt-1">{formatMoney(lead.budget)}</div></div>
              {isAdmin && (
                <div className="col-span-2">
                  <div className="text-xs text-muted-foreground">Source <span className="text-[10px] text-muted-foreground/60">(admin only)</span></div>
                  <div className="text-sm mt-1">{lead.source || "—"}</div>
                </div>
              )}
            </div>
            {lead.scenario && (
              <div className="pt-3 border-t">
                <div className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Situation</div>
                <div className="text-sm leading-relaxed whitespace-pre-wrap">{lead.scenario}</div>
              </div>
            )}
            <div className="flex gap-2 pt-3">
              <CallButton phone={lead.phone} leadId={lead.id} className="flex-1" label="Call" />
              <Button variant="outline" onClick={() => setQuickOpen(true)}>Log</Button>
              {isAdmin && (
                <Button
                  variant="outline"
                  title="Edit lead details"
                  onClick={() => setEditOpen(true)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              )}
              {isAdmin && (
                <Button
                  variant="outline"
                  title="Move to Recycle Bin"
                  onClick={() => setRecycleOpen(true)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <div className="lg:col-span-2 space-y-4">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Add a note</CardTitle></CardHeader>
            <CardContent>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Type a note about this lead — what happened, what's the next move?" rows={3} />
              <div className="flex justify-end mt-2">
                <Button size="sm" onClick={saveNote} disabled={!note.trim()}><MessageSquare className="h-4 w-4 mr-1.5" /> Save Note</Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">In-call tools</CardTitle></CardHeader>
            <CardContent>
              <CallActionsBar lead={{ id: lead.id, phone: lead.phone }} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">SMS</CardTitle></CardHeader>
            <CardContent>
              <SmsThread leadId={lead.id} leadPhone={lead.phone} />
            </CardContent>
          </Card>

          {calls.length > 0 && (
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">Calls & recordings</CardTitle></CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {calls.map((c) => (
                    <div key={c.id} className="flex flex-col gap-1.5 rounded-md border p-2.5">
                      <div className="flex items-center gap-2 text-xs">
                        <span className={cn("h-2 w-2 rounded-full",
                          c.status === "answered" || c.status === "ended" ? "bg-emerald-500"
                          : c.status === "missed" ? "bg-rose-500"
                          : "bg-amber-500"
                        )} />
                        <span className="font-medium capitalize">{c.direction} · {c.status ?? "unknown"}</span>
                        <span className="text-muted-foreground ml-auto">{relativeTime(c.started_at ?? c.created_at)}</span>
                      </div>
                      {c.duration_seconds ? (
                        <div className="text-[11px] text-muted-foreground font-mono">
                          {Math.floor(c.duration_seconds / 60)}m {c.duration_seconds % 60}s
                        </div>
                      ) : null}
                      {c.recording_url && <RecordingPlayer url={c.recording_url} durationSec={c.duration_seconds} />}
                      {c.ai_summary && (
                        <div className="text-[11px] bg-muted/40 rounded p-2 mt-1">
                          <span className="font-semibold">AI:</span> {c.ai_summary}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Activity Timeline</CardTitle></CardHeader>
            <CardContent>
              {leadHistory.length === 0 ? (
                <div className="text-sm text-muted-foreground text-center py-8">No activity yet. Log your first call to populate history.</div>
              ) : (
                <div className="space-y-3">
                  {leadHistory.map((h) => (
                    <div key={h.id} className="flex gap-3">
                      <div className={cn("h-2 w-2 rounded-full mt-2 shrink-0",
                        h.disposition === "Answered" || h.disposition === "Qualified" ? "bg-emerald-500"
                        : h.disposition === "Not Interested" || h.disposition === "Wrong Number" ? "bg-rose-500"
                        : h.disposition === "Callback Requested" ? "bg-amber-500"
                        : "bg-muted-foreground/40"
                      )} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-medium">{h.disposition || h.type}</span>
                          <span className="text-xs text-muted-foreground">{relativeTime(h.created_at)}</span>
                        </div>
                        {h.note && <div className="text-sm text-muted-foreground mt-0.5">{h.note}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <QuickLogModal open={quickOpen} onOpenChange={setQuickOpen} lead={lead} />
      {isAdmin && (
        <EditLeadDialog open={editOpen} onOpenChange={setEditOpen} lead={lead} />
      )}
      <ReasonPickerDialog
        open={recycleOpen}
        onOpenChange={setRecycleOpen}
        title="Move to Recycle Bin"
        description="The lead stays in the system so a future import can't accidentally re-add the same number. Pick a reason so it's filterable later."
        contextLine={`${lead.name}${lead.company ? ` · ${lead.company}` : ""}`}
        presets={RECYCLE_REASONS}
        confirmLabel="Recycle"
        onConfirm={async (reason) => {
          // Await the Supabase write before navigating away. Navigating
          // while the soft-delete is still on the wire was how leads ended
          // up silently restored after a refresh.
          try {
            await deleteLead(lead.id, reason);
            toast.success("Moved to Recycle Bin");
            router.push("/leads");
          } catch (err: any) {
            toast.error(`Couldn't move to Recycle Bin — ${err?.message ?? "try again"}`);
          }
        }}
      />
    </div>
  );
}
