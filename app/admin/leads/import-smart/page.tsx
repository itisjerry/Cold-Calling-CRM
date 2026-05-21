"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Sparkles, Upload, FileText, FileSpreadsheet, FileType, X, AlertTriangle, ArrowRight, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useStore, useIsAdmin } from "@/lib/store";
import { SERVICE_CATEGORIES, categoryColor } from "@/lib/lead-taxonomy";

type DupInfo = {
  location: "recycled" | "sandbox" | "not_interested" | "admin_queue" | "active";
  location_label: string;
  owner_id: string | null;
  name: string | null;
  company: string | null;
  match_kind?: "hard" | "fuzzy";
};

type PreviewLead = {
  name: string;
  company: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  industry: string | null;
  service_interest: string | null;
  source: string;
  scenario: string;
  service_category: string | null;
  priority: "urgent" | "high" | "normal" | "low";
  temperature: "Hot" | "Warm" | "Cold";
  tags: string[];
  needs_review: boolean;
  review_reason: string | null;
  _duplicate?: boolean;
  _dup_info?: DupInfo;
};

const PRIORITY_COLORS: Record<string, string> = {
  urgent: "bg-rose-500/15 text-rose-700 border-rose-500/30",
  high:   "bg-amber-500/15 text-amber-700 border-amber-500/30",
  normal: "bg-zinc-500/10 text-zinc-700 border-zinc-300",
  low:    "bg-slate-500/10 text-slate-600 border-slate-300",
};

// Last-resort review reason when the AI flagged a row but didn't say why.
// Looks at what's actually missing on the row so the admin still gets a hint.
function autoReviewReason(l: PreviewLead): string {
  const missing: string[] = [];
  if (!l.name?.trim() || l.name.trim().length < 2) missing.push("name");
  if (!l.phone?.trim() && !l.email?.trim()) missing.push("phone or email");
  if (!l.company?.trim()) missing.push("company");
  if (missing.length) return `Missing ${missing.join(", ")} — confirm before importing.`;
  return "Row was ambiguous — sanity-check the fields before importing.";
}

export default function SmartImportPage() {
  const router = useRouter();
  const isAdmin = useIsAdmin();
  const users = useStore((s) => s.users);
  const agents = users.filter((u) => u.role === "agent" && u.active);

  const [files, setFiles] = React.useState<File[]>([]);
  const [pasted, setPasted] = React.useState("");
  const [extracting, setExtracting] = React.useState(false);
  const [committing, setCommitting] = React.useState(false);
  const [leads, setLeads] = React.useState<PreviewLead[] | null>(null);
  const [sources, setSources] = React.useState<{ filename: string; kind: string; rowEstimate: number }[]>([]);
  const [defaultOwner, setDefaultOwner] = React.useState<string>("");

  React.useEffect(() => {
    if (!isAdmin) router.replace("/dashboard");
  }, [isAdmin, router]);

  if (!isAdmin) return null;

  const totalSize = files.reduce((s, f) => s + f.size, 0);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const dropped = Array.from(e.dataTransfer.files);
    setFiles((prev) => [...prev, ...dropped]);
  };

  const onPickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    setFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
    e.target.value = ""; // allow re-picking same file
  };

  const extract = async () => {
    if (files.length === 0 && !pasted.trim()) {
      toast.error("Drop a file or paste text first");
      return;
    }
    setExtracting(true);
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append("files", f));
      if (pasted.trim()) fd.append("text", pasted);
      const res = await fetch("/api/leads/smart-import", { method: "POST", body: fd });
      const body = await res.json();
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      setLeads(body.leads);
      setSources(body.sources);
      toast.success(`Extracted ${body.leads.length} lead${body.leads.length === 1 ? "" : "s"}`, {
        description: `${body.duplicates} duplicate${body.duplicates === 1 ? "" : "s"} flagged · ${body.leads.filter((l: PreviewLead) => l.needs_review).length} need review`,
      });
    } catch (err: any) {
      toast.error("Extraction failed", { description: err?.message });
    } finally {
      setExtracting(false);
    }
  };

  const commit = async () => {
    if (!leads?.length) return;
    setCommitting(true);
    try {
      const payload = leads.filter((l) => !l._duplicate).map((l) => ({
        ...l,
        owner_id: defaultOwner || undefined,
      }));
      const res = await fetch("/api/leads/commit-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leads: payload, skip_duplicates: true }),
      });
      const body = await res.json();
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      const parts: string[] = [];
      if (body.inserted_with_owner > 0) parts.push(`${body.inserted_with_owner} pushed to agent`);
      if (body.inserted_unassigned_no_phone > 0) parts.push(`${body.inserted_unassigned_no_phone} held back — no phone number`);
      if (body.skipped > 0) parts.push(`${body.skipped} skipped`);
      toast.success(`Imported ${body.inserted} leads`, {
        description: parts.join(" · "),
        duration: 8000,
      });
      router.push(body.inserted_unassigned_no_phone > 0 ? "/admin/leads?filter=no_phone" : "/admin/leads");
    } catch (err: any) {
      toast.error("Import failed", { description: err?.message });
    } finally {
      setCommitting(false);
    }
  };

  // Update / remove by lead-object identity. The editable preview table only
  // iterates over the non-duplicate subset, so positional indexes into that
  // filtered view don't match the master `leads` array — we resolve back to
  // the original reference here.
  const updateLead = (target: PreviewLead, patch: Partial<PreviewLead>) => {
    setLeads((prev) => prev?.map((l) => (l === target ? { ...l, ...patch } : l)) ?? null);
  };

  const removeLead = (target: PreviewLead) => {
    setLeads((prev) => prev?.filter((l) => l !== target) ?? null);
  };

  const removeFile = (i: number) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== i));
  };

  if (leads !== null) {
    const duplicates = leads.filter((l) => l._duplicate);
    const editable = leads.filter((l) => !l._duplicate);
    const importable = editable.length;
    const noPhone = editable.filter((l) => !l.phone?.trim()).length;
    return (
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" /> Review extracted leads
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {leads.length} found · {importable} ready to import · {duplicates.length} duplicates skipped ·{" "}
              {editable.filter((l) => l.needs_review).length} need review
              {noPhone > 0 && <> · <span className="text-amber-600 font-medium">{noPhone} have no phone</span> (stay in admin queue)</>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={defaultOwner}
              onChange={(e) => setDefaultOwner(e.target.value)}
              className="rounded-md border bg-background px-2 py-1.5 text-sm"
            >
              <option value="">Assign owner later</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
            </select>
            <Button variant="ghost" onClick={() => { setLeads(null); setSources([]); }}>Start over</Button>
            <Button onClick={commit} disabled={committing || importable === 0}>
              {committing ? "Importing…" : <>Import {importable} leads <ArrowRight className="h-4 w-4 ml-1" /></>}
            </Button>
          </div>
        </div>

        {duplicates.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Badge variant="outline" className="border-rose-500/40 text-rose-600">{duplicates.length}</Badge>
                Duplicates — already in your database, will not be imported again
              </CardTitle>
            </CardHeader>
            <div className="px-6 pb-4">
              <p className="text-xs text-muted-foreground mb-2">
                One lead = one record. These were matched by phone or email against existing leads (active, sandbox, Not Interested, or Recycle Bin). They stay where they already are.
              </p>
              <div className="overflow-x-auto max-h-60 border rounded-md">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="text-left p-2 font-medium">Incoming</th>
                      <th className="text-left p-2 font-medium">Phone / Email</th>
                      <th className="text-left p-2 font-medium">Already in</th>
                      <th className="text-left p-2 font-medium">Existing record</th>
                    </tr>
                  </thead>
                  <tbody>
                    {duplicates.map((l, i) => (
                      <tr key={i} className="border-t">
                        <td className="p-2 align-top">
                          <div className="font-medium">{l.name}</div>
                          {l.company && <div className="text-muted-foreground text-[11px]">{l.company}</div>}
                        </td>
                        <td className="p-2 align-top font-mono text-[11px]">
                          {l.phone && <div>{l.phone}</div>}
                          {l.email && <div className="text-muted-foreground">{l.email}</div>}
                        </td>
                        <td className="p-2 align-top">
                          <span className="text-rose-700 dark:text-rose-400 font-medium">{l._dup_info?.location_label ?? "—"}</span>
                        </td>
                        <td className="p-2 align-top text-muted-foreground">
                          {l._dup_info?.name ?? "—"}{l._dup_info?.company ? ` · ${l._dup_info.company}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Card>
        )}

        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-t border-b text-xs text-muted-foreground bg-muted/40">
                  <th className="text-left p-2.5 font-medium">Status</th>
                  <th className="text-left p-2.5 font-medium">Name / Company</th>
                  <th className="text-left p-2.5 font-medium">Contact</th>
                  <th className="text-left p-2.5 font-medium">Category</th>
                  <th className="text-left p-2.5 font-medium">Priority</th>
                  <th className="text-left p-2.5 font-medium">Source <span className="text-[10px]">(admin)</span></th>
                  <th className="text-left p-2.5 font-medium">Scenario</th>
                  <th className="text-left p-2.5 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {editable.map((l, i) => (
                  <tr key={i} className={cn("border-b align-top",
                    l.needs_review && "bg-amber-500/5",
                  )}>
                    <td className="p-2.5 whitespace-nowrap align-top max-w-[220px]">
                      {l.needs_review && (
                        <>
                          <Badge variant="outline" className="border-amber-500/40 text-amber-600">
                            <AlertTriangle className="h-3 w-3 mr-1" />Review
                          </Badge>
                          <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-1 whitespace-normal leading-snug italic">
                            {l.review_reason || autoReviewReason(l)}
                          </div>
                          {l._dup_info?.match_kind === "fuzzy" && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-1 whitespace-normal leading-snug">
                              Possibly the same person as <span className="font-medium">{l._dup_info.name}</span>
                              {l._dup_info.company ? ` (${l._dup_info.company})` : ""} — already in {l._dup_info.location_label}.
                            </div>
                          )}
                        </>
                      )}
                      {!l.needs_review && <span className="text-xs text-emerald-600">✓ Ready</span>}
                    </td>
                    <td className="p-2.5 min-w-[180px]">
                      <Input value={l.name} onChange={(e) => updateLead(l, { name: e.target.value })} className="h-7 text-sm" />
                      <Input value={l.company ?? ""} onChange={(e) => updateLead(l, { company: e.target.value })} placeholder="Company" className="h-7 text-xs mt-1" />
                    </td>
                    <td className="p-2.5 min-w-[180px]">
                      <Input value={l.phone ?? ""} onChange={(e) => updateLead(l, { phone: e.target.value })} placeholder="Phone" className="h-7 text-sm font-mono" />
                      <Input value={l.email ?? ""} onChange={(e) => updateLead(l, { email: e.target.value })} placeholder="Email" className="h-7 text-xs mt-1" />
                    </td>
                    <td className="p-2.5 min-w-[140px]">
                      <select
                        value={l.service_category ?? ""}
                        onChange={(e) => updateLead(l, { service_category: e.target.value || null })}
                        className={cn(
                          "rounded-md border px-1.5 py-0.5 text-xs font-medium w-full",
                          l.service_category ? categoryColor(l.service_category) : "border-border bg-muted/30 text-muted-foreground",
                        )}
                      >
                        <option value="">— uncategorized</option>
                        {SERVICE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                    <td className="p-2.5">
                      <select
                        value={l.priority}
                        onChange={(e) => updateLead(l, { priority: e.target.value as any })}
                        className={cn("rounded-md border px-1.5 py-0.5 text-xs font-medium", PRIORITY_COLORS[l.priority])}
                      >
                        <option value="urgent">urgent</option>
                        <option value="high">high</option>
                        <option value="normal">normal</option>
                        <option value="low">low</option>
                      </select>
                    </td>
                    <td className="p-2.5 min-w-[160px]">
                      <Input value={l.source} onChange={(e) => updateLead(l, { source: e.target.value })} className="h-7 text-xs" />
                    </td>
                    <td className="p-2.5 min-w-[260px]">
                      <Textarea value={l.scenario} onChange={(e) => updateLead(l, { scenario: e.target.value })} rows={2} className="text-xs" />
                    </td>
                    <td className="p-2.5">
                      <Button size="icon" variant="ghost" onClick={() => removeLead(l)} title="Remove from import">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" /> Smart lead import
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Drop in any combination of <strong>CSV, Excel, PDF, or text</strong>. The columns and layout don't matter — AI figures out which fields are which. Source + scenario + priority are inferred from context.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Files</CardTitle>
        </CardHeader>
        <div className="px-6 pb-6">
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={onDrop}
            className="block border-2 border-dashed rounded-lg p-8 text-center cursor-pointer hover:bg-accent/40 transition-colors"
          >
            <input type="file" multiple accept=".csv,.xlsx,.xls,.pdf,.txt,text/*" onChange={onPickFiles} className="hidden" />
            <Upload className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
            <div className="text-sm font-medium">Drop files here or click to browse</div>
            <div className="text-xs text-muted-foreground mt-1">
              .csv · .xlsx · .xls · .pdf · .txt — multiple files OK
            </div>
          </label>

          {files.length > 0 && (
            <div className="mt-4 space-y-1.5">
              {files.map((f, i) => {
                const Icon = f.name.endsWith(".pdf") ? FileType : f.name.match(/\.xlsx?$/) ? FileSpreadsheet : FileText;
                return (
                  <div key={i} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 bg-muted/30">
                    <Icon className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm flex-1 truncate">{f.name}</span>
                    <span className="text-xs text-muted-foreground">{(f.size / 1024).toFixed(1)} KB</span>
                    <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => removeFile(i)}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                );
              })}
              <div className="text-xs text-muted-foreground pt-1">
                {files.length} file{files.length === 1 ? "" : "s"} · {(totalSize / 1024).toFixed(1)} KB total
              </div>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">…or paste raw text</CardTitle>
        </CardHeader>
        <div className="px-6 pb-6">
          <Textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={"Paste any unstructured lead notes here — emails, free-form chat exports, scraped contact lists, etc."}
            rows={8}
            className="font-mono text-xs"
          />
        </div>
      </Card>

      <div className="flex items-center gap-3">
        <Button onClick={extract} disabled={extracting} size="lg" className="bg-gradient-to-r from-primary to-indigo-500">
          {extracting ? "Analyzing…" : <><Sparkles className="h-4 w-4 mr-1.5" /> Extract leads with AI</>}
        </Button>
        <Button asChild variant="ghost">
          <Link href="/admin/leads">Cancel</Link>
        </Button>
        <span className="text-xs text-muted-foreground ml-auto">
          Powered by Claude Sonnet 4.6 · admin-only · agents will never see this page
        </span>
      </div>
    </div>
  );
}
