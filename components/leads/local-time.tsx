"use client";
import * as React from "react";
import { localTime, callWindowState, tzAbbreviation, resolveTimezone } from "@/lib/timezones";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Clock } from "lucide-react";

interface Props { timezone?: string | null; city?: string | null; state?: string | null; country?: string | null; compact?: boolean; }

export function LocalTime({ timezone, city, state, country, compact }: Props) {
  const settings = useStore((s) => s.settings);
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  // Fall back to a city/state/country lookup when the lead's timezone column
  // wasn't populated at insert time (older imports). Means the tz pill shows
  // immediately without a DB backfill blocking the UI.
  const effectiveTz = timezone || ((city || country) ? resolveTimezone(city, state, country) : null);
  const time = localTime(effectiveTz, now);
  const tz = tzAbbreviation(effectiveTz, now);
  const win = callWindowState(effectiveTz, settings.call_window_start, settings.call_window_end);
  const dot = win === "in" ? "bg-emerald-500" : win === "edge" ? "bg-amber-500" : "bg-red-500";
  const label = win === "in" ? "In window" : win === "edge" ? "Edge" : "Off-hours";
  const tzTitle = effectiveTz ? `${effectiveTz}${tz ? ` (${tz})` : ""} — ${label}` : label;

  if (compact) {
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-xs font-mono")} title={tzTitle}>
        <span className={cn("h-1.5 w-1.5 rounded-full", dot)} />
        {time}{tz && <span className="text-muted-foreground"> {tz}</span>}
      </span>
    );
  }
  return (
    <div className="flex flex-col" title={tzTitle}>
      <div className="flex items-center gap-1.5 text-sm font-medium whitespace-nowrap">
        <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        {city}{state ? `, ${state}` : ""}
      </div>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-mono whitespace-nowrap">
        <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", dot)} />
        {time}{tz && <> <span>{tz}</span></>} · {label}
      </div>
    </div>
  );
}
