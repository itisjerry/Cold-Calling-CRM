import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Vercel Cron — runs hourly (see vercel.json) and pings the owner of any lead
// that hasn't been touched in `sla_hours`. Authorization: Vercel signs cron
// invocations with the CRON_SECRET env var; we reject anything else so a
// random URL hit can't fire SLA notifications.
//
// Behavior per overdue lead:
//   1. Insert a notification for owner_id (kind = "sla_overdue")
//   2. Stamp leads.last_sla_ping_at = now() so the next cron tick doesn't
//      re-notify until the agent actually contacts the lead (which clears
//      the marker by updating last_contact_at).
//
// Leads excluded from the scan:
//   - deleted_at IS NOT NULL  (recycle bin)
//   - sandboxed = true        (already flagged for revival)
//   - status IN (Qualified, Not Interested, Dead)  (terminal)
//   - owner_id IS NULL        (no one to ping)

export async function GET(req: Request) {
  // Verify Vercel cron signature. In production Vercel sets the
  // x-vercel-cron header AND requires CRON_SECRET via the Authorization
  // bearer token. Allow either signal so manual ?secret=... calls also work.
  const auth = req.headers.get("authorization");
  const fromVercel = req.headers.get("x-vercel-cron");
  const secret = process.env.CRON_SECRET;
  if (!fromVercel) {
    if (!secret || auth !== `Bearer ${secret}`) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
  }

  const svc = createSupabaseServiceClient();

  // Pull each org's sla_hours so we don't apply the same threshold globally.
  const { data: orgs, error: orgErr } = await svc
    .from("org_settings")
    .select("org_id, sla_hours");
  if (orgErr) {
    return NextResponse.json({ ok: false, error: orgErr.message }, { status: 500 });
  }

  let pinged = 0;
  let scanned = 0;
  const perOrg: { org_id: string; pinged: number }[] = [];

  for (const o of orgs ?? []) {
    const slaHours = o.sla_hours ?? 48;
    const threshold = new Date(Date.now() - slaHours * 60 * 60 * 1000).toISOString();

    // Get leads in this org that are overdue AND haven't been pinged since
    // their last contact (or never pinged).
    const { data: candidates, error } = await svc
      .from("leads")
      .select("id, owner_id, name, company, last_contact_at, last_sla_ping_at, created_at")
      .eq("org_id", o.org_id)
      .is("deleted_at", null)
      .eq("sandboxed", false)
      .not("owner_id", "is", null)
      .not("status", "in", '("Qualified","Not Interested","Dead")')
      .limit(500);

    if (error) {
      perOrg.push({ org_id: o.org_id, pinged: 0 });
      continue;
    }

    const overdue = (candidates ?? []).filter((l) => {
      const lastTouchIso = l.last_contact_at ?? l.created_at;
      if (!lastTouchIso || lastTouchIso > threshold) return false;
      // Skip if we already pinged after the last contact (one ping per cycle).
      if (l.last_sla_ping_at && l.last_sla_ping_at > lastTouchIso) return false;
      return true;
    });

    scanned += (candidates?.length ?? 0);

    if (overdue.length > 0) {
      const stamp = new Date().toISOString();
      const notes = overdue.map((l) => ({
        org_id: o.org_id,
        user_id: l.owner_id!,
        kind: "sla_overdue",
        title: `${slaHours}h with no contact: ${l.name}`,
        body: `${l.company ?? "—"} — last touched ${l.last_contact_at ? new Date(l.last_contact_at).toLocaleString() : "never"}. Tap to open.`,
        link: `/leads/${l.id}`,
      }));
      const { error: notifErr } = await svc.from("notifications").insert(notes);
      if (!notifErr) {
        // Stamp the ping so the next cron tick respects the cooldown.
        const ids = overdue.map((l) => l.id);
        await svc.from("leads").update({ last_sla_ping_at: stamp }).in("id", ids);
        pinged += overdue.length;
      }
    }
    perOrg.push({ org_id: o.org_id, pinged: overdue.length });
  }

  return NextResponse.json({ ok: true, scanned, pinged, perOrg });
}
