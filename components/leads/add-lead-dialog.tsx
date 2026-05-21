"use client";
import * as React from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Plus, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { toast } from "sonner";
import { PHONE_LABELS } from "@/lib/lead-taxonomy";
import type { LeadPhone } from "@/types";

interface Props { open: boolean; onOpenChange: (o: boolean) => void; }

// One row in the phones editor — label + number. The first row is the lead's
// primary number (stored on lead.phone). Rows 2..N go into lead.additional_phones.
type PhoneRow = { label: string; number: string };

const DEFAULT_FORM = {
  name: "", company: "", title: "", email: "",
  city: "", state: "", country: "US", industry: "",
  service_interest: "Web Dev", source: "Manual",
  temperature: "Warm", status: "New", notes: "",
};

const DEFAULT_PHONES: PhoneRow[] = [{ label: "Direct", number: "" }];

export function AddLeadDialog({ open, onOpenChange }: Props) {
  const addLead = useStore((s) => s.addLead);
  const [form, setForm] = React.useState(DEFAULT_FORM);
  // Phones are a separate piece of state — the form values map 1:1 to lead
  // columns but phones get split: row[0] → lead.phone, row[1..] → additional.
  const [phones, setPhones] = React.useState<PhoneRow[]>(DEFAULT_PHONES);

  const update = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const updatePhone = (i: number, patch: Partial<PhoneRow>) => {
    setPhones((ps) => ps.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));
  };
  const addPhone = () => {
    // Suggest the next unused label so a fresh row doesn't default to a
    // duplicate of an existing one — e.g. if Direct + Cell are taken, the
    // new row starts as "Office".
    const taken = new Set(phones.map((p) => p.label));
    const next = PHONE_LABELS.find((l) => !taken.has(l)) ?? "Other";
    setPhones((ps) => [...ps, { label: next, number: "" }]);
  };
  const removePhone = (i: number) => {
    setPhones((ps) => (ps.length > 1 ? ps.filter((_, idx) => idx !== i) : ps));
  };

  const submit = () => {
    if (!form.name.trim()) {
      toast.error("Name is required");
      return;
    }
    // Validate phones: at least the primary number must be filled. Strip
    // empties so we don't persist phantom rows.
    const filled = phones
      .map((p) => ({ label: p.label.trim() || "Other", number: p.number.trim() }))
      .filter((p) => p.number.length > 0);
    if (filled.length === 0) {
      toast.error("At least one phone number is required");
      return;
    }
    const [primary, ...rest] = filled;
    const additional: LeadPhone[] = rest;

    addLead({
      ...form,
      phone: primary.number,
      additional_phones: additional,
    } as any);
    toast.success(`Added ${form.name}${additional.length ? ` (with ${additional.length + 1} numbers)` : ""}`);
    onOpenChange(false);
    setForm(DEFAULT_FORM);
    setPhones(DEFAULT_PHONES);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Add a lead</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Label>Name *</Label><Input value={form.name} onChange={(e) => update("name", e.target.value)} /></div>
          <div><Label>Company</Label><Input value={form.company} onChange={(e) => update("company", e.target.value)} /></div>
          <div><Label>Title</Label><Input value={form.title} onChange={(e) => update("title", e.target.value)} /></div>
          <div className="col-span-2"><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => update("email", e.target.value)} /></div>

          {/* Phone numbers — repeating rows. First row is the primary (used
              for dedupe + CallButton); the rest go into additional_phones. */}
          <div className="col-span-2">
            <div className="flex items-center justify-between mb-1.5">
              <Label>Phone number{phones.length > 1 ? "s" : ""} *</Label>
              <Button type="button" variant="ghost" size="sm" onClick={addPhone} className="h-7 px-2 text-xs">
                <Plus className="h-3.5 w-3.5 mr-1" /> Add number
              </Button>
            </div>
            <div className="space-y-1.5">
              {phones.map((p, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <Select value={p.label} onValueChange={(v) => updatePhone(i, { label: v })}>
                    <SelectTrigger className="h-9 w-[110px] shrink-0 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PHONE_LABELS.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Input
                    value={p.number}
                    onChange={(e) => updatePhone(i, { number: e.target.value })}
                    placeholder={i === 0 ? "Primary number — used for dialing & dedupe" : "Additional number"}
                    className="flex-1 font-mono text-sm"
                  />
                  {phones.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removePhone(i)}
                      className="h-9 w-9 shrink-0 text-muted-foreground"
                      title="Remove this number"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div><Label>City</Label><Input value={form.city} onChange={(e) => update("city", e.target.value)} /></div>
          <div><Label>State</Label><Input value={form.state} onChange={(e) => update("state", e.target.value)} /></div>
          <div>
            <Label>Service Interest</Label>
            <Select value={form.service_interest} onValueChange={(v) => update("service_interest", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {["Web Dev", "Branding", "E-com", "SEO", "Marketing", "Design"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Temperature</Label>
            <Select value={form.temperature} onValueChange={(v) => update("temperature", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {["Hot", "Warm", "Cold"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2"><Label>Notes</Label><Textarea rows={2} value={form.notes} onChange={(e) => update("notes", e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit}>Add Lead</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
