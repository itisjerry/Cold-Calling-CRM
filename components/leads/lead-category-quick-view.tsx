"use client";
import * as React from "react";
import Link from "next/link";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { categoryColor } from "@/lib/lead-taxonomy";
import { cn, formatPhone, relativeTime, TEMP_COLORS, STATUS_COLORS } from "@/lib/utils";
import { ArrowUpRight, Flame, Thermometer, Snowflake, AlertTriangle } from "lucide-react";
import type { Lead } from "@/types";

type Props = {
  lead: Lead;
};

// Small hover-card built on top of Radix Popover. We drive `open` manually
// so we can:
//   1. Open on hover-in (not just click) — agents skim hundreds of rows.
//   2. Stay open while the cursor moves from trigger → content (Popover by
//      default only closes when click-away fires; with hover we'd lose the
//      content the instant the cursor leaves the pill).
//   3. Close after a short grace period so a tiny mouse jiggle doesn't flash
//      the popover away.
// The pill itself stays the focusable trigger, and the popover ALSO listens
// for hover events so moving into it counts as "still hovered".
const CLOSE_GRACE_MS = 120;

export function LeadCategoryQuickView({ lead }: Props) {
  const [open, setOpen] = React.useState(false);
  const closeTimer = React.useRef<number | null>(null);

  const openNow = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setOpen(true);
  };
  const scheduleClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
      closeTimer.current = null;
    }, CLOSE_GRACE_MS);
  };
  React.useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  const cat = lead.service_category;
  // Uncategorized leads still get a pill — the agent always has a hover
  // target, and the muted dashed style signals "I'm a placeholder, click
  // through to set me." This is way better UX than the pill simply not
  // appearing for the rows the agent most needs to look at.
  const pillClass = cat
    ? cn(
        "inline-flex items-center rounded-md border px-1.5 py-0 text-[10px] font-medium cursor-help select-none",
        categoryColor(cat),
      )
    : "inline-flex items-center rounded-md border border-dashed border-border bg-muted/30 text-muted-foreground px-1.5 py-0 text-[10px] font-medium cursor-help select-none";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <span
          className={pillClass}
          onMouseEnter={openNow}
          onMouseLeave={scheduleClose}
          onFocus={openNow}
          onBlur={scheduleClose}
          tabIndex={0}
          aria-label={cat ? `Category ${cat} — hover or focus for details` : "Uncategorized — hover or focus for details"}
        >
          {cat ?? "Uncategorized"}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={4}
        className="w-[340px] p-0 text-xs"
        // Keep the popover open if the user moves their cursor into it.
        onMouseEnter={openNow}
        onMouseLeave={scheduleClose}
        // Don't steal focus on open — the agent's keyboard focus probably
        // belongs in the table or a hotkey scope.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <QuickViewBody lead={lead} />
      </PopoverContent>
    </Popover>
  );
}

function QuickViewBody({ lead }: { lead: Lead }) {
  const cat = lead.service_category;
  const scenario = (lead.scenario ?? "").trim();
  return (
    <div className="divide-y">
      {/* Header — name, company, category pill, deep link */}
      <div className="px-3 py-2.5 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-sm truncate">{lead.name || "(no name)"}</div>
          {(lead.company || lead.title) && (
            <div className="text-[11px] text-muted-foreground truncate">
              {[lead.title, lead.company].filter(Boolean).join(" · ")}
            </div>
          )}
          <div className="mt-1.5">
            <span className={cn(
              "inline-flex items-center rounded-md border px-1.5 py-0 text-[10px] font-medium",
              cat ? categoryColor(cat) : "border-dashed border-border bg-muted/30 text-muted-foreground",
            )}>
              {cat ?? "Uncategorized"}
            </span>
          </div>
        </div>
        <Link
          href={`/leads/${lead.id}`}
          className="shrink-0 inline-flex items-center gap-0.5 rounded-md border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          title="Open full lead page"
        >
          Open <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>

      {/* Situation — primary content of the quick view */}
      <div className="px-3 py-2.5">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1 font-medium">
          Situation
        </div>
        {scenario ? (
          <div className="whitespace-pre-wrap leading-relaxed text-foreground/90">{scenario}</div>
        ) : (
          <div className="flex items-center gap-1.5 italic text-muted-foreground">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            No situation captured for this lead yet.
          </div>
        )}
      </div>

      {/* Quick facts — status, priority, temperature, attempts, contact */}
      <div className="px-3 py-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
        <Row label="Status">
          <span className={cn("inline-flex rounded-md px-1.5 py-0 text-[10px] font-medium", STATUS_COLORS[lead.status])}>
            {lead.status}
          </span>
        </Row>
        <Row label="Priority">
          <span className={cn(
            "inline-flex rounded-md border px-1.5 py-0 text-[10px] font-medium uppercase",
            lead.priority === "urgent" && "bg-rose-500/15 text-rose-700 border-rose-500/30",
            lead.priority === "high"   && "bg-amber-500/15 text-amber-700 border-amber-500/30",
            lead.priority === "normal" && "bg-zinc-500/10 text-zinc-700 border-zinc-300",
            lead.priority === "low"    && "bg-slate-500/10 text-slate-600 border-slate-300",
          )}>
            {lead.priority}
          </span>
        </Row>
        <Row label="Temp">
          <span className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0 text-[10px] font-medium", TEMP_COLORS[lead.temperature])}>
            {lead.temperature === "Hot" ? <Flame className="h-2.5 w-2.5" />
              : lead.temperature === "Warm" ? <Thermometer className="h-2.5 w-2.5" />
              : <Snowflake className="h-2.5 w-2.5" />}
            {lead.temperature}
          </span>
        </Row>
        <Row label="Attempts">
          <span className="font-mono">{lead.attempts}</span>
        </Row>
        <Row label="Phone">
          <span className="font-mono truncate">{lead.phone ? formatPhone(lead.phone) : <span className="text-muted-foreground italic">—</span>}</span>
        </Row>
        <Row label="Location">
          <span className="truncate">
            {[lead.city, lead.state].filter(Boolean).join(", ") || <span className="text-muted-foreground italic">—</span>}
          </span>
        </Row>
        <Row label="Last contact">
          <span className="text-muted-foreground">{lead.last_contact_at ? relativeTime(lead.last_contact_at) : "—"}</span>
        </Row>
        <Row label="Next callback">
          <span className="text-muted-foreground">{lead.next_callback_at ? relativeTime(lead.next_callback_at) : "—"}</span>
        </Row>
      </div>

      {/* Service interest, if more specific than the category — gives the
          agent a one-glance reminder of what the lead specifically asked for. */}
      {lead.service_interest && (
        <div className="px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5 font-medium">Wants</div>
          <div className="text-foreground/90">{lead.service_interest}</div>
        </div>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="truncate ml-auto text-right">{children}</span>
    </div>
  );
}
