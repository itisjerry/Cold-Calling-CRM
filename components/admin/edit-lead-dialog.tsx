"use client";
import * as React from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useStore } from "@/lib/store";
import { SERVICE_CATEGORIES } from "@/lib/lead-taxonomy";
import { toast } from "sonner";
import type { Lead, LeadStatus, LeadTemp, LeadPriority, PipelineStage } from "@/types";

// Admin-only "edit everything" dialog for a lead. The phone numbers stay
// in their own block (LeadPhonesBlock) because they have phone-specific
// validation + dedupe rules; this dialog covers every other field.

const STATUS_OPTIONS: LeadStatus[] = [
  "New", "Attempting", "Connected", "In Discussion", "Follow-up",
  "Qualified", "Not Interested", "Dead",
];
const TEMP_OPTIONS: LeadTemp[] = ["Hot", "Warm", "Cold"];
const PRIORITY_OPTIONS: LeadPriority[] = ["urgent", "high", "normal", "low"];
const PIPELINE_OPTIONS: PipelineStage[] = [
  "New", "Contacted", "Qualified", "Proposal", "Won", "Lost",
];

// Sentinel used for the "no value" option in the Radix Select — Radix
// doesn't accept an empty string as an option value, so we map "__none__"
// back to null on save.
const NONE = "__none__";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lead: Lead;
};

export function EditLeadDialog({ open, onOpenChange, lead }: Props) {
  const updateLead = useStore((s) => s.updateLead);

  // Local form state — initialized from the lead on open, written back on save.
  const [form, setForm] = React.useState(() => toForm(lead));

  // Re-sync when the dialog is opened for a different lead (or the same lead
  // after an external update arrives).
  React.useEffect(() => {
    if (open) setForm(toForm(lead));
  }, [open, lead.id, lead.updated_at]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((s) => ({ ...s, [key]: value }));

  const save = () => {
    const patch: Partial<Lead> = {
      name: form.name.trim() || "Unnamed",
      title: emptyToNull(form.title),
      company: emptyToNull(form.company),
      email: emptyToNull(form.email),
      city: emptyToNull(form.city),
      state: emptyToNull(form.state),
      country: emptyToNull(form.country),
      industry: emptyToNull(form.industry),
      service_interest: emptyToNull(form.service_interest),
      service_category: form.service_category === NONE ? null : form.service_category,
      source: emptyToNull(form.source),
      tags: form.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      status: form.status,
      temperature: form.temperature,
      priority: form.priority,
      pipeline: form.pipeline,
      decision_maker: form.decision_maker,
      budget: form.budget.trim() ? Number(form.budget) : null,
      scenario: emptyToNull(form.scenario),
      notes: emptyToNull(form.notes),
    };
    updateLead(lead.id, patch);
    toast.success("Lead updated");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit lead</DialogTitle>
          <DialogDescription>
            Update any field. Phone numbers have their own editor on the lead page.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Title">
            <Input value={form.title} onChange={(e) => set("title", e.target.value)} />
          </Field>
          <Field label="Company">
            <Input value={form.company} onChange={(e) => set("company", e.target.value)} />
          </Field>
          <Field label="Email">
            <Input
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
            />
          </Field>
          <Field label="City">
            <Input value={form.city} onChange={(e) => set("city", e.target.value)} />
          </Field>
          <Field label="State / Region">
            <Input value={form.state} onChange={(e) => set("state", e.target.value)} />
          </Field>
          <Field label="Country">
            <Input value={form.country} onChange={(e) => set("country", e.target.value)} />
          </Field>
          <Field label="Industry">
            <Input value={form.industry} onChange={(e) => set("industry", e.target.value)} />
          </Field>
          <Field label="Service interest" className="sm:col-span-2">
            <Input
              value={form.service_interest}
              onChange={(e) => set("service_interest", e.target.value)}
              placeholder="What specifically did they ask about?"
            />
          </Field>
          <Field label="Category">
            <Select
              value={form.service_category ?? NONE}
              onValueChange={(v) => set("service_category", v)}
            >
              <SelectTrigger><SelectValue placeholder="Pick a category" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>— uncategorized</SelectItem>
                {SERVICE_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Source">
            <Input
              value={form.source}
              onChange={(e) => set("source", e.target.value)}
              placeholder="e.g. CSV import, Referral, Web form"
            />
          </Field>
          <Field label="Status">
            <Select
              value={form.status}
              onValueChange={(v) => set("status", v as LeadStatus)}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((s) => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Temperature">
            <Select
              value={form.temperature}
              onValueChange={(v) => set("temperature", v as LeadTemp)}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {TEMP_OPTIONS.map((t) => (
                  <SelectItem key={t} value={t}>{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Priority">
            <Select
              value={form.priority}
              onValueChange={(v) => set("priority", v as LeadPriority)}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {PRIORITY_OPTIONS.map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Pipeline">
            <Select
              value={form.pipeline}
              onValueChange={(v) => set("pipeline", v as PipelineStage)}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {PIPELINE_OPTIONS.map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Budget (USD)">
            <Input
              type="number"
              inputMode="decimal"
              value={form.budget}
              onChange={(e) => set("budget", e.target.value)}
              placeholder="0"
            />
          </Field>
          <Field label="Tags" className="sm:col-span-2">
            <Input
              value={form.tags}
              onChange={(e) => set("tags", e.target.value)}
              placeholder="comma-separated, e.g. enterprise, urgent"
            />
          </Field>
          <div className="sm:col-span-2 flex items-center gap-2">
            <Checkbox
              id="edit-lead-dm"
              checked={form.decision_maker}
              onCheckedChange={(v) => set("decision_maker", !!v)}
            />
            <Label htmlFor="edit-lead-dm" className="text-sm cursor-pointer">
              Decision maker
            </Label>
          </div>
          <Field label="Situation / context" className="sm:col-span-2">
            <Textarea
              rows={3}
              value={form.scenario}
              onChange={(e) => set("scenario", e.target.value)}
              placeholder="Background on this lead — why they reached out, what stage they're at…"
            />
          </Field>
          <Field label="Notes" className="sm:col-span-2">
            <Textarea
              rows={3}
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Free-form notes. Adding a note from the lead page appends to this."
            />
          </Field>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save}>Save changes</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label, className, children,
}: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

type FormState = {
  name: string;
  title: string;
  company: string;
  email: string;
  city: string;
  state: string;
  country: string;
  industry: string;
  service_interest: string;
  service_category: string;
  source: string;
  tags: string;
  status: LeadStatus;
  temperature: LeadTemp;
  priority: LeadPriority;
  pipeline: PipelineStage;
  decision_maker: boolean;
  budget: string;
  scenario: string;
  notes: string;
};

function toForm(lead: Lead): FormState {
  return {
    name: lead.name ?? "",
    title: lead.title ?? "",
    company: lead.company ?? "",
    email: lead.email ?? "",
    city: lead.city ?? "",
    state: lead.state ?? "",
    country: lead.country ?? "",
    industry: lead.industry ?? "",
    service_interest: lead.service_interest ?? "",
    service_category: lead.service_category ?? NONE,
    source: lead.source ?? "",
    tags: (lead.tags ?? []).join(", "),
    status: lead.status,
    temperature: lead.temperature,
    priority: lead.priority,
    pipeline: lead.pipeline,
    decision_maker: !!lead.decision_maker,
    budget: lead.budget == null ? "" : String(lead.budget),
    scenario: lead.scenario ?? "",
    notes: lead.notes ?? "",
  };
}

function emptyToNull(v: string): string | null {
  const t = v.trim();
  return t === "" ? null : t;
}
