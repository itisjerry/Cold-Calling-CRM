"use client";
import * as React from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

// Heartbeat: keeps the signed-in user's `profiles.presence` set to 'available'
// while a tab is active and 'offline' when they leave. Cheap and dumb on purpose.
export function AgentPresenceBeacon() {
  React.useEffect(() => {
    let cancel = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    (async () => {
      const supa = createSupabaseBrowserClient();
      const { data: { user } } = await supa.auth.getUser();
      if (!user || cancel) return;

      const setPresence = (p: string) =>
        supa.from("profiles").update({ presence: p }).eq("id", user.id);

      await setPresence("available");
      timer = setInterval(() => setPresence("available"), 60_000);

      const onVis = () => setPresence(document.visibilityState === "visible" ? "available" : "away");
      const onLeave = () => setPresence("offline");
      document.addEventListener("visibilitychange", onVis);
      window.addEventListener("beforeunload", onLeave);

      return () => {
        if (timer) clearInterval(timer);
        document.removeEventListener("visibilitychange", onVis);
        window.removeEventListener("beforeunload", onLeave);
        setPresence("offline");
      };
    })();

    return () => { cancel = true; if (timer) clearInterval(timer); };
  }, []);

  return null;
}
