import type { Lead, ScoringWeights } from "@/types";
import { callWindowState, localDayHour } from "./timezones";

export const DEFAULT_WEIGHTS: ScoringWeights = {
  hot: 100, warm: 60, cold: 30,
  recencyMax: 30, recencyDecayDays: 30,
  callbackToday: 80, callbackOverdue: 60,
  tueThuBoost: 25, inWindowBoost: 20,
  attemptPenalty: 5, staleAgePenalty: 20,
};

/** A single contributing factor to the final score. UI surfaces these in a
 *  popover so the agent can see *why* a lead is ranked where it is. */
export type ScoreFactor = {
  label: string;       // short factor name e.g. "Temperature: Hot"
  delta: number;       // positive = boost, negative = penalty
  reason?: string;     // optional one-liner explanation
};

export type ScoreBreakdown = {
  total: number;
  factors: ScoreFactor[];
};

export function scoreLeadDetailed(
  lead: Lead,
  weights: ScoringWeights = DEFAULT_WEIGHTS,
  windowStart = 9,
  windowEnd = 18,
  now: Date = new Date(),
): ScoreBreakdown {
  const factors: ScoreFactor[] = [];
  const push = (label: string, delta: number, reason?: string) => {
    if (delta === 0) return;
    factors.push({ label, delta: Math.round(delta), reason });
  };

  // Temperature
  if (lead.temperature === "Hot") push("Hot lead", weights.hot, "Hot temperature carries the biggest base boost.");
  else if (lead.temperature === "Warm") push("Warm lead", weights.warm);
  else push("Cold lead", weights.cold);

  // Recency: newer = bigger boost
  const ageMs = now.getTime() - new Date(lead.created_at).getTime();
  const ageDays = ageMs / (1000 * 60 * 60 * 24);
  const recencyBoost = Math.max(0, weights.recencyMax * (1 - ageDays / weights.recencyDecayDays));
  if (recencyBoost > 0) {
    push(
      `Fresh (${Math.round(ageDays)}d old)`,
      recencyBoost,
      `Boost decays linearly across ${weights.recencyDecayDays} days from creation.`,
    );
  }

  // Callback due
  if (lead.next_callback_at) {
    const cb = new Date(lead.next_callback_at).getTime();
    const diff = cb - now.getTime();
    const day = 24 * 60 * 60 * 1000;
    if (diff < 0 && Math.abs(diff) < 14 * day) {
      push("Callback overdue", weights.callbackOverdue, "Promised callback is past due — call now.");
    } else if (diff >= 0 && diff < day) {
      push("Callback today", weights.callbackToday, "Promised callback falls within the next 24h.");
    }
  }

  // Tue/Thu boost for follow-ups
  const today = now.getDay();
  if ((today === 2 || today === 4) && lead.status === "Follow-up") {
    push("Tue/Thu follow-up", weights.tueThuBoost, "Follow-ups historically convert better mid-week.");
  }

  // In window
  if (callWindowState(lead.timezone, windowStart, windowEnd) === "in") {
    push("In their calling window", weights.inWindowBoost, `Local time is within ${windowStart}:00–${windowEnd}:00 in their timezone.`);
  }

  // Attempt penalty
  const attemptPenalty = Math.max(0, lead.attempts - 1) * weights.attemptPenalty;
  if (attemptPenalty > 0) {
    push(`${lead.attempts} attempts`, -attemptPenalty, "Each attempt past the first costs a small penalty.");
  }

  // Stale
  if (ageDays > 60) {
    push(`Stale (>${Math.round(ageDays)}d)`, -weights.staleAgePenalty, "Leads older than 60 days lose engagement.");
  }

  // Status modifiers
  if (lead.status === "Dead" || lead.status === "Not Interested") {
    push(`${lead.status}`, -200, "Terminal status — effectively removed from rotation.");
  }
  if (lead.status === "Qualified") {
    push("Qualified", 30, "Already qualified — keep it warm.");
  }

  const total = Math.round(factors.reduce((sum, f) => sum + f.delta, 0));
  return { total, factors };
}

export function scoreLead(
  lead: Lead,
  weights: ScoringWeights = DEFAULT_WEIGHTS,
  windowStart = 9,
  windowEnd = 18,
  now: Date = new Date(),
): number {
  return scoreLeadDetailed(lead, weights, windowStart, windowEnd, now).total;
}

export function sortByScore(leads: Lead[], weights?: ScoringWeights, ws = 9, we = 18): Lead[] {
  return [...leads].sort((a, b) => scoreLead(b, weights, ws, we) - scoreLead(a, weights, ws, we));
}
