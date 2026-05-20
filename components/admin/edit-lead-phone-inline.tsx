"use client";
import * as React from "react";
import { useStore } from "@/lib/store";
import { formatPhone, normalizePhone } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhoneOff, Check, X, Pencil } from "lucide-react";
import { toast } from "sonner";

/**
 * Inline phone editor for the admin's lead table. Empty cells show a clear
 * "Add phone" affordance so the admin can fill in missing numbers and
 * immediately push those leads to an agent.
 *
 * Phone updates flow through the store → Supabase via the existing sync
 * bridge. No extra API needed.
 */
export function EditLeadPhoneInline({ leadId, currentPhone }: { leadId: string; currentPhone: string | null }) {
  const updateLead = useStore((s) => s.updateLead);
  const [editing, setEditing] = React.useState(false);
  const [value, setValue] = React.useState(currentPhone ?? "");

  React.useEffect(() => { setValue(currentPhone ?? ""); }, [currentPhone]);

  const save = () => {
    const trimmed = value.trim();
    if (!trimmed) {
      setEditing(false);
      return;
    }
    updateLead(leadId, { phone: trimmed, phone_normalized: normalizePhone(trimmed) });
    setEditing(false);
    toast.success("Phone saved");
  };

  if (editing) {
    return (
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") { setValue(currentPhone ?? ""); setEditing(false); }
          }}
          placeholder="+1 555 …"
          className="h-7 w-36 font-mono text-xs"
        />
        <Button size="icon" variant="ghost" className="h-6 w-6 text-emerald-600" onClick={save}><Check className="h-3.5 w-3.5" /></Button>
        <Button size="icon" variant="ghost" className="h-6 w-6 text-muted-foreground" onClick={() => { setValue(currentPhone ?? ""); setEditing(false); }}><X className="h-3.5 w-3.5" /></Button>
      </div>
    );
  }

  if (!currentPhone?.trim()) {
    return (
      <button onClick={() => setEditing(true)} className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-700 hover:bg-amber-500/20 transition-colors">
        <PhoneOff className="h-3 w-3" /> Add phone
      </button>
    );
  }

  return (
    <button onClick={() => setEditing(true)} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground group">
      <span className="font-mono">{formatPhone(currentPhone)}</span>
      <Pencil className="h-2.5 w-2.5 opacity-0 group-hover:opacity-100" />
    </button>
  );
}
