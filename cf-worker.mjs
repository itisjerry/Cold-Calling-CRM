// Worker entry: the OpenNext app plus the daily jobs Vercel Cron used to call (same paths and secrets the routes check).
// The cron schedule lives in wrangler.jsonc (UTC, as on Vercel).
import app from "./.open-next/worker.js";

export default {
  fetch: app.fetch,
  async scheduled(event, env, ctx) {
    if (event.cron !== "0 9 * * *") return;
    const jobs = [
      ["/api/cloudtalk/poll", env.CLOUDTALK_WEBHOOK_SECRET],
      ["/api/cron/sla-check", env.CRON_SECRET],
    ];
    for (const [path, secret] of jobs) {
      const res = await app.fetch(new Request(`https://crm.pixellabsstudio.com${path}`, { headers: { authorization: `Bearer ${secret}` } }), env, ctx);
      if (!res.ok) console.error(`${path} answered ${res.status}`);
    }
  },
};
