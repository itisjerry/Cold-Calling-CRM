"use client";
import * as React from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Sparkles, TrendingUp, TrendingDown } from "lucide-react";
import { scoreLeadDetailed, type ScoreBreakdown } from "@/lib/scoring";
import { useStore } from "@/lib/store";
import type { Lead } from "@/types";

// Click/tap the lead's score chip to see exactly why it ranks where it does.
// Lazy-computes the breakdown on open so we don't pay the cost for every
// row in the table.

export function ScoreBreakdownPopover({ lead, children }: { lead: Lead; children: React.ReactNode }) {
  const settings = useStore((s) => s.settings);
  const [breakdown, setBreakdown] = React.useState<ScoreBreakdown | null>(null);

  return (
    <Popover onOpenChange={(open) => {
      if (open) {
        setBreakdown(scoreLeadDetailed(lead, settings.scoring, settings.call_window_start, settings.call_window_end));
      }
    }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="cursor-help focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded"
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="p-3 border-b bg-muted/30">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold">Score breakdown</span>
            <span className="ml-auto text-base font-bold tabular-nums">
              {breakdown?.total ?? 0}
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
            How Helio ranks this lead in your queue. Tune the weights from
            <span className="font-medium"> Settings → Scoring</span>.
          </p>
        </div>

        {breakdown && breakdown.factors.length > 0 ? (
          <ul className="divide-y">
            {breakdown.factors.map((f, i) => {
              const positive = f.delta > 0;
              return (
                <li key={i} className="px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    {positive ? (
                      <TrendingUp className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <TrendingDown className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                    )}
                    <span className="font-medium flex-1">{f.label}</span>
                    <span className={cn(
                      "font-mono tabular-nums font-semibold",
                      positive ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
                    )}>
                      {positive ? "+" : ""}{f.delta}
                    </span>
                  </div>
                  {f.reason && (
                    <div className="text-[11px] text-muted-foreground mt-0.5 ml-5 leading-snug">
                      {f.reason}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="p-4 text-xs text-muted-foreground text-center">
            No active factors. The base temperature score still applies.
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
