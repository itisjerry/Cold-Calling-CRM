"use client";
import * as React from "react";
import { Phone, Pencil, Plus, X, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CallButton } from "@/components/leads/call-button";
import { PHONE_LABELS } from "@/lib/lead-taxonomy";
import { formatPhone } from "@/lib/utils";
import { useStore } from "@/lib/store";
import type { Lead, LeadPhone } from "@/types";
import { cn } from "@/lib/utils";

type Props = {
  lead: Pick<Lead, "id" | "phone" | "additional_phones">;
  /** Admin gets the edit pencil + inline editor. Agents see read-only numbers
   *  with a Call button per row. */
  canEdit: boolean;
};

// Internal "row" model — flattens primary phone + additional phones into a
// single editable list so the editor logic stays simple. On save we split
// row[0] back to lead.phone and row[1..] to lead.additional_phones.
type Row = { label: string; number: string };

/** Stacked phone rows for a lead — primary + any additional numbers (direct,
 *  cell, office, etc.). Each row has its own Call button. Admins can flip the
 *  block into edit mode to add / rename / remove numbers. */
export function LeadPhonesBlock({ lead, canEdit }: Props) {
  const updateLead = useStore((s) => s.updateLead);
  const [editing, setEditing] = React.useState(false);

  // Build the display list. The primary number always comes first and labels
  // as "Direct" if no other context (most legacy leads).
  const rows: Row[] = React.useMemo(() => {
    const out: Row[] = [];
    if (lead.phone) out.push({ label: "Direct", number: lead.phone });
    (lead.additional_phones ?? []).forEach((p) => out.push({ label: p.label || "Other", number: p.number }));
    return out;
  }, [lead.phone, lead.additional_phones]);

  if (editing) {
    return (
      <PhoneEditor
        initial={rows.length > 0 ? rows : [{ label: "Direct", number: "" }]}
        onCancel={() => setEditing(false)}
        onSave={(next) => {
          const filled = next
            .map((r) => ({ label: r.label.trim() || "Other", number: r.number.trim() }))
            .filter((r) => r.number.length > 0);
          const primary = filled[0]?.number ?? null;
          const additional: LeadPhone[] = filled.slice(1);
          updateLead(lead.id, {
            phone: primary,
            additional_phones: additional,
          } as any);
          setEditing(false);
        }}
      />
    );
  }

  if (rows.length === 0) {
    return (
      <div className="flex items-center gap-2 min-w-0">
        <Phone className="h-4 w-4 text-muted-foreground shrink-0" />
        <span className="text-muted-foreground truncate">No phone number</span>
        {canEdit && (
          <Button variant="ghost" size="icon" className="h-6 w-6 ml-auto" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2 min-w-0">
          {/* Phone icon only on the first row keeps the visual rhythm tight
              when there are several numbers stacked. */}
          {i === 0 ? (
            <Phone className="h-4 w-4 text-muted-foreground shrink-0" />
          ) : (
            <span className="h-4 w-4 shrink-0" />
          )}
          <span className={cn(
            "inline-flex shrink-0 items-center rounded-md border px-1.5 py-0 text-[10px] font-medium uppercase tracking-wide",
            "bg-muted/40 text-muted-foreground border-border",
          )}>
            {r.label}
          </span>
          <span className="truncate font-mono">{formatPhone(r.number)}</span>
          <CallButton
            phone={r.number}
            leadId={lead.id}
            size="icon"
            variant="ghost"
            label=""
            className="h-7 w-7 ml-auto shrink-0"
          />
          {canEdit && i === 0 && (
            <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => setEditing(true)} title="Edit numbers">
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

// ---- Inline editor ---------------------------------------------------------
// Kept in the same file because it's only used here and shares the Row type.

function PhoneEditor({
  initial,
  onCancel,
  onSave,
}: {
  initial: Row[];
  onCancel: () => void;
  onSave: (rows: Row[]) => void;
}) {
  const [rows, setRows] = React.useState<Row[]>(initial.length > 0 ? initial : [{ label: "Direct", number: "" }]);

  const update = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const remove = (i: number) =>
    setRows((rs) => (rs.length > 1 ? rs.filter((_, idx) => idx !== i) : rs));
  const add = () => {
    const taken = new Set(rows.map((r) => r.label));
    const next = PHONE_LABELS.find((l) => !taken.has(l)) ?? "Other";
    setRows((rs) => [...rs, { label: next, number: "" }]);
  };

  return (
    <div className="space-y-1.5 rounded-md border bg-muted/20 p-2">
      <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
        <span className="font-medium">Edit phone numbers</span>
        <span className="text-[10px]">First number is the primary (used for dialing & dedupe)</span>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <Select value={r.label} onValueChange={(v) => update(i, { label: v })}>
            <SelectTrigger className="h-8 w-[100px] shrink-0 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PHONE_LABELS.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input
            value={r.number}
            onChange={(e) => update(i, { number: e.target.value })}
            placeholder={i === 0 ? "Primary number" : "Additional number"}
            className="h-8 flex-1 font-mono text-xs"
          />
          {rows.length > 1 && (
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" onClick={() => remove(i)} title="Remove">
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      ))}
      <div className="flex items-center justify-between pt-1">
        <Button type="button" variant="ghost" size="sm" onClick={add} className="h-7 px-2 text-xs">
          <Plus className="h-3.5 w-3.5 mr-1" /> Add number
        </Button>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} className="h-7 px-2 text-xs">
            Cancel
          </Button>
          <Button type="button" size="sm" onClick={() => onSave(rows)} className="h-7 px-2 text-xs">
            <Check className="h-3.5 w-3.5 mr-1" /> Save
          </Button>
        </div>
      </div>
    </div>
  );
}
