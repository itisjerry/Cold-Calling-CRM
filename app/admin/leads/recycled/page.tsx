"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStore, useIsAdmin } from "@/lib/store";
import { cn, formatPhone, relativeTime } from "@/lib/utils";
import { categoryColor, RECYCLE_REASONS } from "@/lib/lead-taxonomy";
import { Trash2, RotateCcw, Search, AlertCircle } from "lucide-react";
import { toast } from "sonner";

export default function RecycleBinPage() {
  const router = useRouter();
  const isAdmin = useIsAdmin();
  const recycled = useStore((s) => s.recycledLeads);
  const users = useStore((s) => s.users);
  const restoreLead = useStore((s) => s.restoreLead);
  const restoreLeadsBulk = useStore((s) => s.restoreLeadsBulk);

  const [query, setQuery] = React.useState("");
  const [reasonFilter, setReasonFilter] = React.useState<string>("all");
  const [categoryFilter, setCategoryFilter] = React.useState<string>("all");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());

  const distinctReasons = React.useMemo(() => {
    const set = new Set<string>();
    recycled.forEach((l) => { if (l.deleted_reason) set.add(l.deleted_reason); });
    return Array.from(set).sort();
  }, [recycled]);
  const distinctCategories = React.useMemo(() => {
    const set = new Set<string>();
    recycled.forEach((l) => { if (l.service_category) set.add(l.service_category); });
    return Array.from(set).sort();
  }, [recycled]);

  React.useEffect(() => {
    if (!isAdmin) router.replace("/dashboard");
  }, [isAdmin, router]);

  if (!isAdmin) return null;

  const userById = React.useMemo(() => {
    const m = new Map<string, string>();
    users.forEach((u) => m.set(u.id, u.full_name));
    return m;
  }, [users]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    let xs = [...recycled].sort((a, b) =>
      (b.deleted_at ?? "").localeCompare(a.deleted_at ?? ""),
    );
    if (q) {
      xs = xs.filter((l) =>
        [l.name, l.company, l.phone, l.email, l.deleted_reason, l.service_category]
          .filter(Boolean)
          .some((v) => v!.toLowerCase().includes(q)),
      );
    }
    if (reasonFilter !== "all") {
      xs = xs.filter((l) => (l.deleted_reason ?? "(none)") === reasonFilter);
    }
    if (categoryFilter !== "all") {
      xs = xs.filter((l) => (l.service_category ?? "(none)") === categoryFilter);
    }
    return xs;
  }, [recycled, query, reasonFilter, categoryFilter]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };
  const toggleAll = () => {
    if (selected.size === filtered.length) setSelected(new Set());
    else setSelected(new Set(filtered.map((l) => l.id)));
  };

  const restoreSelected = async () => {
    if (selected.size === 0) return;
    const count = selected.size;
    try {
      await restoreLeadsBulk([...selected]);
      toast.success(`Restored ${count} lead${count === 1 ? "" : "s"}`);
      setSelected(new Set());
    } catch (err: any) {
      toast.error(`Couldn't restore — ${err?.message ?? "try again"}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
            <Trash2 className="h-5 w-5 sm:h-6 sm:w-6" /> Recycle Bin
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {recycled.length} recycled lead{recycled.length === 1 ? "" : "s"} ·
            kept so future imports can&apos;t accidentally re-add the same numbers
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="ghost">
            <Link href="/admin/leads">Back to All Leads</Link>
          </Button>
          <Button
            size="sm"
            disabled={selected.size === 0}
            onClick={restoreSelected}
          >
            <RotateCcw className="h-4 w-4 mr-1.5" />
            Restore {selected.size > 0 ? `(${selected.size})` : ""}
          </Button>
        </div>
      </div>

      <Card className="border-amber-500/20 bg-amber-500/5">
        <div className="flex gap-3 p-4">
          <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <div className="font-medium text-amber-700 dark:text-amber-400">
              Why we keep recycled leads
            </div>
            <p className="text-muted-foreground mt-1">
              When a lead is deleted, the system keeps it here so the same phone
              number or email can&apos;t sneak back in through a future CSV/PDF
              import. The Smart Import preview will flag any matching upload as
              a duplicate — pointing back to this bin if it lives here.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2 p-3 border-b">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              placeholder="Search by name, company, phone, email, reason…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <Select value={reasonFilter} onValueChange={setReasonFilter}>
            <SelectTrigger className="w-[200px]"><SelectValue placeholder="Reason" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All reasons</SelectItem>
              {RECYCLE_REASONS.filter((r) => r !== "Other").map((r) => (
                <SelectItem key={r} value={r}>{r}</SelectItem>
              ))}
              {distinctReasons.filter((r) => !(RECYCLE_REASONS as readonly string[]).includes(r)).map((r) => (
                <SelectItem key={r} value={r}>{r}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {distinctCategories.length > 0 && (
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-[160px]"><SelectValue placeholder="Category" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {distinctCategories.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {selected.size > 0 && (
            <span className="text-sm text-muted-foreground ml-auto">
              {selected.size} selected
            </span>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted-foreground">
            {recycled.length === 0
              ? "Nothing in the Recycle Bin yet."
              : "No recycled leads match that search."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground bg-muted/40">
                  <th className="p-2.5 w-8">
                    <Checkbox
                      checked={selected.size === filtered.length && filtered.length > 0}
                      onCheckedChange={toggleAll}
                    />
                  </th>
                  <th className="text-left p-2.5 font-medium">Name / Company</th>
                  <th className="text-left p-2.5 font-medium">Category</th>
                  <th className="text-left p-2.5 font-medium">Contact</th>
                  <th className="text-left p-2.5 font-medium">Reason</th>
                  <th className="text-left p-2.5 font-medium">Recycled</th>
                  <th className="text-left p-2.5 font-medium">By</th>
                  <th className="text-right p-2.5 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((l) => (
                  <tr key={l.id} className={cn("border-b align-top hover:bg-accent/40")}>
                    <td className="p-2.5">
                      <Checkbox
                        checked={selected.has(l.id)}
                        onCheckedChange={() => toggle(l.id)}
                      />
                    </td>
                    <td className="p-2.5 min-w-[180px]">
                      <div className="font-medium">{l.name || "Unnamed"}</div>
                      {l.company && (
                        <div className="text-xs text-muted-foreground">{l.company}</div>
                      )}
                      <div className="mt-1 flex gap-1 flex-wrap">
                        <Badge variant="outline" className="text-[10px]">
                          {l.status}
                        </Badge>
                        {l.sandboxed && (
                          <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600">
                            sandbox
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="p-2.5">
                      {l.service_category ? (
                        <Badge variant="outline" className={cn("text-[10px] border", categoryColor(l.service_category))}>
                          {l.service_category}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="p-2.5 min-w-[160px]">
                      {l.phone && (
                        <div className="font-mono text-xs">{formatPhone(l.phone)}</div>
                      )}
                      {l.email && (
                        <div className="text-xs text-muted-foreground truncate max-w-[200px]">
                          {l.email}
                        </div>
                      )}
                      {!l.phone && !l.email && (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="p-2.5 max-w-[220px]">
                      {l.deleted_reason ? (
                        <span className="text-xs">{l.deleted_reason}</span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="p-2.5 text-xs text-muted-foreground whitespace-nowrap">
                      {l.deleted_at ? relativeTime(l.deleted_at) : "—"}
                    </td>
                    <td className="p-2.5 text-xs text-muted-foreground whitespace-nowrap">
                      {l.deleted_by ? userById.get(l.deleted_by) ?? "—" : "—"}
                    </td>
                    <td className="p-2.5 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await restoreLead(l.id);
                            toast.success(`Restored ${l.name}`);
                          } catch (err: any) {
                            toast.error(`Couldn't restore — ${err?.message ?? "try again"}`);
                          }
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1" /> Restore
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
