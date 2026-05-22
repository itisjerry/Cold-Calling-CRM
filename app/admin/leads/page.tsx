"use client";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStore } from "@/lib/store";
import { cn, initials, relativeTime, daysSince, formatPhone, TEMP_COLORS, STATUS_COLORS } from "@/lib/utils";
import { categoryColor, SERVICE_CATEGORIES } from "@/lib/lead-taxonomy";
import { LeadCategoryQuickView } from "@/components/leads/lead-category-quick-view";
import { scoreLead } from "@/lib/scoring";
import { LocalTime } from "@/components/leads/local-time";
import {
  Search, UserPlus, Users, Flame, PhoneOff, LayoutList, LayoutGrid, Snowflake, Thermometer,
  Download, Sparkles,
} from "lucide-react";
import { PushLeadDialog } from "@/components/admin/push-lead-dialog";
import { ReasonPickerDialog } from "@/components/leads/reason-picker-dialog";
import { RECYCLE_REASONS } from "@/lib/lead-taxonomy";
import { EditLeadPhoneInline } from "@/components/admin/edit-lead-phone-inline";
import Papa from "papaparse";
import { toast } from "sonner";

type ViewMode = "admin" | "agent";

function LeadName({ name }: { name?: string | null }) {
  if (!name || name === "Not found") {
    return <span className="text-amber-500 font-medium">No name</span>;
  }
  return <>{name}</>;
}

export default function AdminAllLeadsPage() {
  const leads = useStore((s) => s.leads);
  const users = useStore((s) => s.users);
  const settings = useStore((s) => s.settings);
  const searchParams = useSearchParams();

  const [query, setQuery] = React.useState("");
  const [ownerFilter, setOwnerFilter] = React.useState<string>("all");
  const [tempFilter, setTempFilter] = React.useState<string>("all");
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [categoryFilter, setCategoryFilter] = React.useState<string>("all");
  const [phoneFilter, setPhoneFilter] = React.useState<"all" | "with_phone" | "no_phone">(
    searchParams.get("filter") === "no_phone" ? "no_phone" : "all"
  );
  const [selected, setSelected] = React.useState<string[]>([]);
  const [pushOpen, setPushOpen] = React.useState(false);
  const [recycleOpen, setRecycleOpen] = React.useState(false);
  const [viewMode, setViewMode] = React.useState<ViewMode>("admin");
  const bulkUpdate = useStore((s) => s.bulkUpdate);
  const bulkDelete = useStore((s) => s.bulkDelete);

  const exportCsv = () => {
    const rows = (selected.length ? leads.filter((l) => selected.includes(l.id)) : filtered);
    const csv = Papa.unparse(rows.map(({ ...l }) => l));
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `helio-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rows.length} leads`);
  };

  const noPhoneCount = React.useMemo(() => leads.filter((l) => !l.phone?.trim()).length, [leads]);

  const filtered = React.useMemo(() => {
    const q = query.toLowerCase();
    let xs = leads.filter((l) => {
      if (q && !`${l.name} ${l.company ?? ""} ${l.email ?? ""}`.toLowerCase().includes(q)) return false;
      if (ownerFilter === "unassigned" && l.owner_id) return false;
      if (ownerFilter !== "all" && ownerFilter !== "unassigned" && l.owner_id !== ownerFilter) return false;
      if (tempFilter !== "all" && l.temperature !== tempFilter) return false;
      if (statusFilter !== "all" && l.status !== statusFilter) return false;
      if (categoryFilter !== "all" && (l.service_category ?? "(none)") !== categoryFilter) return false;
      if (phoneFilter === "no_phone" && l.phone?.trim()) return false;
      if (phoneFilter === "with_phone" && !l.phone?.trim()) return false;
      return true;
    });
    if (viewMode === "agent") {
      const scored = xs.map((l) => ({
        ...l,
        _score: scoreLead(l, settings.scoring, settings.call_window_start, settings.call_window_end),
      }));
      scored.sort((a, b) => b._score - a._score);
      return scored as (typeof xs[0] & { _score: number })[];
    }
    return xs as (typeof xs[0] & { _score?: number })[];
  }, [leads, query, ownerFilter, tempFilter, statusFilter, categoryFilter, phoneFilter, viewMode, settings]);

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const toggleAll = () =>
    setSelected((prev) => (prev.length === filtered.length ? [] : filtered.map((l) => l.id)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
            <Users className="h-5 w-5 sm:h-6 sm:w-6" /> All leads
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {leads.length} total · {filtered.length} shown · {selected.length} selected
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* View toggle */}
          <div className="flex items-center rounded-md border overflow-hidden">
            <button
              onClick={() => setViewMode("admin")}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors",
                viewMode === "admin"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              )}
            >
              <LayoutList className="h-3.5 w-3.5" />
              Admin view
            </button>
            <button
              onClick={() => setViewMode("agent")}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors",
                viewMode === "agent"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Agent view
            </button>
          </div>
          <Button asChild size="sm" variant="outline">
            <Link href="/admin/leads/import-smart"><Sparkles className="h-4 w-4 mr-1.5" /> Smart import</Link>
          </Button>
          <Button size="sm" variant="outline" onClick={exportCsv}>
            <Download className="h-4 w-4 mr-1.5" /> Export {selected.length > 0 ? `(${selected.length})` : "all"}
          </Button>
          <Button size="sm" disabled={selected.length === 0} onClick={() => setPushOpen(true)}>
            <UserPlus className="h-4 w-4 mr-1.5" /> Push to agent{selected.length > 1 ? "s" : ""} ({selected.length})
          </Button>
        </div>
      </div>

{/* Floating bulk-actions pill — matches the agent /leads page so the UI is consistent */}
      {selected.length > 0 && (
        <div className="fixed bottom-20 lg:bottom-6 inset-x-3 lg:inset-x-auto lg:left-1/2 lg:-translate-x-1/2 z-40 max-w-full rounded-2xl lg:rounded-full border bg-card shadow-lg px-3 lg:px-4 py-2 overflow-hidden">
          <div className="flex items-center gap-2 overflow-x-auto">
            <span className="text-sm font-medium shrink-0">{selected.length} selected</span>
            <div className="h-4 w-px bg-border shrink-0" />
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => { bulkUpdate(selected, { temperature: "Hot" }); toast.success(`Marked ${selected.length} as Hot`); setSelected([]); }}>Mark Hot</Button>
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => { bulkUpdate(selected, { temperature: "Warm" }); toast.success(`Marked ${selected.length} as Warm`); setSelected([]); }}>Mark Warm</Button>
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => { bulkUpdate(selected, { temperature: "Cold" }); toast.success(`Marked ${selected.length} as Cold`); setSelected([]); }}>Mark Cold</Button>
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => { bulkUpdate(selected, { status: "Follow-up" as any }); toast.success(`Moved ${selected.length} to Follow-up`); setSelected([]); }}>Follow-up</Button>
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setPushOpen(true)}>
              <UserPlus className="h-3.5 w-3.5 mr-1" /> Push to agent
            </Button>
            <Button size="sm" variant="ghost" className="shrink-0 text-destructive hover:text-destructive" onClick={() => setRecycleOpen(true)}>Recycle</Button>
          </div>
        </div>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-2 p-3 border-b">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              placeholder="Search by name, company, email…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <Select value={ownerFilter} onValueChange={setOwnerFilter}>
            <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All owners</SelectItem>
              <SelectItem value="unassigned">Unassigned</SelectItem>
              {users.filter((u) => u.role === "agent").map((u) => (
                <SelectItem key={u.id} value={u.id}>{u.full_name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={tempFilter} onValueChange={setTempFilter}>
            <SelectTrigger className="w-[120px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All temps</SelectItem>
              <SelectItem value="Hot">Hot</SelectItem>
              <SelectItem value="Warm">Warm</SelectItem>
              <SelectItem value="Cold">Cold</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="New">New</SelectItem>
              <SelectItem value="Attempting">Attempting</SelectItem>
              <SelectItem value="Connected">Connected</SelectItem>
              <SelectItem value="In Discussion">In Discussion</SelectItem>
              <SelectItem value="Follow-up">Follow-up</SelectItem>
              <SelectItem value="Qualified">Qualified</SelectItem>
              <SelectItem value="Not Interested">Not Interested</SelectItem>
              <SelectItem value="Dead">Dead</SelectItem>
            </SelectContent>
          </Select>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="Category" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {SERVICE_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>{c}</SelectItem>
              ))}
              <SelectItem value="(none)">— uncategorized</SelectItem>
            </SelectContent>
          </Select>
          <Select value={phoneFilter} onValueChange={(v) => setPhoneFilter(v as any)}>
            <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All leads</SelectItem>
              <SelectItem value="with_phone">Has phone</SelectItem>
              <SelectItem value="no_phone">No phone ({noPhoneCount})</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {noPhoneCount > 0 && phoneFilter !== "no_phone" && (
          <div className="mx-3 mt-3 mb-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs flex items-center gap-2">
            <PhoneOff className="h-3.5 w-3.5 text-amber-600" />
            <span className="text-amber-700 dark:text-amber-400">
              {noPhoneCount} lead{noPhoneCount === 1 ? "" : "s"} {noPhoneCount === 1 ? "has" : "have"} no phone number — agents can't see them yet.
            </span>
            <button onClick={() => setPhoneFilter("no_phone")} className="ml-auto text-amber-700 underline hover:text-amber-900">
              Show only those →
            </button>
          </div>
        )}

        <div className="overflow-x-auto">
          {viewMode === "admin" ? (
            /* ── Admin view ── */
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground bg-muted/30">
                  <th className="p-3 w-10">
                    <Checkbox checked={filtered.length > 0 && selected.length === filtered.length} onCheckedChange={toggleAll} />
                  </th>
                  <th className="text-left p-3 font-medium">Lead</th>
                  <th className="text-left p-3 font-medium">Owner</th>
                  <th className="text-left p-3 font-medium">Phone</th>
                  <th className="text-left p-3 font-medium min-w-[180px]">Location · Local time</th>
                  <th className="text-left p-3 font-medium">Status</th>
                  <th className="text-left p-3 font-medium">Temp</th>
                  <th className="text-left p-3 font-medium">Attempts</th>
                  <th className="text-left p-3 font-medium">Last touch</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, 200).map((l) => {
                  const owner = users.find((u) => u.id === l.owner_id);
                  const stale = l.last_contact_at && daysSince(l.last_contact_at) > 14;
                  return (
                    <tr key={l.id} className="border-b hover:bg-accent">
                      <td className="p-3">
                        <Checkbox checked={selected.includes(l.id)} onCheckedChange={() => toggle(l.id)} />
                      </td>
                      <td className="p-3">
                        <Link href={`/leads/${l.id}`} className="font-medium hover:text-primary flex items-center gap-1">
                          {l.temperature === "Hot" && <Flame className="h-3 w-3 text-red-500" />}
                          <LeadName name={l.name} />
                        </Link>
                        <div className="text-xs text-muted-foreground">{l.company ?? "—"}</div>
                        {/* Category pill doubles as the lead's quick-view: hovering
                            opens a popover with the situation + key facts. Always
                            rendered so admins see at a glance which leads are
                            still uncategorized. */}
                        <div className="mt-1">
                          <LeadCategoryQuickView lead={l} />
                        </div>
                      </td>
                      <td className="p-3">
                        {owner ? (
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-5 w-5 rounded-full flex items-center justify-center text-[9px] font-bold text-white"
                              style={{ background: owner.avatar_color }}
                            >
                              {initials(owner.full_name)}
                            </span>
                            <span className="text-xs">{owner.full_name}</span>
                          </div>
                        ) : (
                          <Badge variant="outline" className="text-rose-600 border-rose-500/30 text-[10px]">Unassigned</Badge>
                        )}
                      </td>
                      <td className="p-3 text-xs">
                        <EditLeadPhoneInline leadId={l.id} currentPhone={l.phone} />
                      </td>
                      <td className="p-3 min-w-[180px] align-top">
                        <LocalTime timezone={l.timezone} city={l.city} state={l.state} country={l.country} />
                      </td>
                      <td className="p-3"><Badge variant="outline">{l.status}</Badge></td>
                      <td className="p-3">
                        <Badge variant="outline" className={cn(
                          l.temperature === "Hot" && "text-red-600 border-red-500/30",
                          l.temperature === "Warm" && "text-amber-600 border-amber-500/30",
                          l.temperature === "Cold" && "text-sky-600 border-sky-500/30",
                        )}>{l.temperature}</Badge>
                      </td>
                      <td className="p-3">{l.attempts}</td>
                      <td className={cn("p-3 text-xs", stale ? "text-rose-600" : "text-muted-foreground")}>
                        {l.last_contact_at ? relativeTime(l.last_contact_at) : "never"}
                      </td>
                    </tr>
                  );
                })}
                {filtered.length > 200 && (
                  <tr><td colSpan={9} className="p-3 text-center text-xs text-muted-foreground">Showing first 200 of {filtered.length} matches.</td></tr>
                )}
              </tbody>
            </table>
          ) : (
            /* ── Agent view ── */
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground bg-muted/30">
                  <th className="p-3 w-10">
                    <Checkbox checked={filtered.length > 0 && selected.length === filtered.length} onCheckedChange={toggleAll} />
                  </th>
                  <th className="text-left p-3 font-medium">Lead</th>
                  <th className="text-left p-3 font-medium">Company</th>
                  <th className="text-left p-3 font-medium">Owner</th>
                  <th className="text-left p-3 font-medium min-w-[180px]">Location · Local time</th>
                  <th className="text-left p-3 font-medium">Status</th>
                  <th className="text-left p-3 font-medium">Priority</th>
                  <th className="text-left p-3 font-medium">Temp</th>
                  <th className="text-left p-3 font-medium">Score</th>
                  <th className="text-left p-3 font-medium">Attempts</th>
                  <th className="text-left p-3 font-medium">Last touch</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, 200).map((l) => {
                  const owner = users.find((u) => u.id === l.owner_id);
                  const scored = l as typeof l & { _score?: number };
                  return (
                    <tr key={l.id} className="border-b hover:bg-accent/40 transition-colors">
                      <td className="p-3">
                        <Checkbox checked={selected.includes(l.id)} onCheckedChange={() => toggle(l.id)} />
                      </td>
                      <td className="p-3">
                        <Link href={`/leads/${l.id}`} className="font-medium hover:text-primary">
                          <LeadName name={l.name} />
                        </Link>
                        <div className="text-xs text-muted-foreground">{formatPhone(l.phone)}</div>
                      </td>
                      <td className="p-3">
                        <div>{l.company}</div>
                        <div className="text-xs text-muted-foreground">{l.title}</div>
                      </td>
                      <td className="p-3">
                        {owner ? (
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-5 w-5 rounded-full flex items-center justify-center text-[9px] font-bold text-white"
                              style={{ background: owner.avatar_color }}
                            >
                              {initials(owner.full_name)}
                            </span>
                            <span className="text-xs">{owner.full_name}</span>
                          </div>
                        ) : (
                          <Badge variant="outline" className="text-rose-600 border-rose-500/30 text-[10px]">Unassigned</Badge>
                        )}
                      </td>
                      <td className="p-3 min-w-[180px] align-top">
                        <LocalTime timezone={l.timezone} city={l.city} state={l.state} country={l.country} />
                      </td>
                      <td className="p-3">
                        <span className={cn("inline-flex rounded-md px-2 py-0.5 text-xs font-medium", STATUS_COLORS[l.status])}>
                          {l.status}
                        </span>
                      </td>
                      <td className="p-3">
                        <span className={cn(
                          "inline-flex rounded-md border px-1.5 py-0.5 text-[10px] font-medium uppercase",
                          l.priority === "urgent" && "bg-rose-500/15 text-rose-700 border-rose-500/30",
                          l.priority === "high"   && "bg-amber-500/15 text-amber-700 border-amber-500/30",
                          l.priority === "normal" && "bg-zinc-500/10 text-zinc-700 border-zinc-300",
                          l.priority === "low"    && "bg-slate-500/10 text-slate-600 border-slate-300",
                        )}>
                          {l.priority}
                        </span>
                      </td>
                      <td className="p-3">
                        <span className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium", TEMP_COLORS[l.temperature])}>
                          {l.temperature === "Hot" ? <Flame className="h-3 w-3" /> : l.temperature === "Warm" ? <Thermometer className="h-3 w-3" /> : <Snowflake className="h-3 w-3" />}
                          {l.temperature}
                        </span>
                      </td>
                      <td className="p-3 font-mono text-xs">{scored._score ?? "—"}</td>
                      <td className="p-3">
                        <span className={cn(
                          "inline-flex items-center justify-center h-6 min-w-[24px] px-1.5 rounded-md text-xs font-mono",
                          l.attempts === 0 ? "bg-muted" : l.attempts >= 4 ? "bg-orange-500/15 text-orange-600" : "bg-primary/10 text-primary"
                        )}>
                          {l.attempts}
                        </span>
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">
                        {l.last_contact_at ? relativeTime(l.last_contact_at) : "never"}
                      </td>
                    </tr>
                  );
                })}
                {filtered.length > 200 && (
                  <tr><td colSpan={11} className="p-3 text-center text-xs text-muted-foreground">Showing first 200 of {filtered.length} matches.</td></tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <PushLeadDialog open={pushOpen} onOpenChange={setPushOpen} leadIds={selected} />
      <ReasonPickerDialog
        open={recycleOpen}
        onOpenChange={setRecycleOpen}
        title="Move to Recycle Bin"
        description="They'll stop appearing in any view but stay in the system so future imports can't re-add them."
        contextLine={`${selected.length} lead${selected.length === 1 ? "" : "s"} selected`}
        presets={RECYCLE_REASONS}
        confirmLabel={`Recycle ${selected.length}`}
        onConfirm={async (reason) => {
          const count = selected.length;
          try {
            await bulkDelete(selected, reason);
            toast.success(`Moved ${count} to Recycle Bin`);
            setSelected([]);
          } catch (err: any) {
            toast.error(`Couldn't move to Recycle Bin — ${err?.message ?? "try again"}`);
          }
        }}
      />
    </div>
  );
}
