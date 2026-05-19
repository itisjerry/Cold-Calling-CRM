"use client";
import * as React from "react";
import { createSupabaseBrowserClient } from "./supabase/client";

// Generic Supabase Realtime subscription for a single table.
// Fires `onChange` with the new row + event type on insert / update / delete.
export function useRealtimeTable<T = any>(
  table: string,
  onChange: (row: T, event: "INSERT" | "UPDATE" | "DELETE") => void,
  filter?: string, // e.g. "lead_id=eq.<uuid>"
) {
  const cbRef = React.useRef(onChange);
  cbRef.current = onChange;

  React.useEffect(() => {
    const supa = createSupabaseBrowserClient();
    const channel = supa
      .channel(`realtime:${table}:${filter ?? "*"}:${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes" as any,
        { event: "*", schema: "public", table, ...(filter ? { filter } : {}) },
        (payload: any) => {
          const row = (payload.new ?? payload.old) as T;
          cbRef.current(row, payload.eventType);
        },
      )
      .subscribe();
    return () => { supa.removeChannel(channel); };
  }, [table, filter]);
}

// Presence channel for "who's online" — uses Supabase Realtime presence.
export function usePresence(channelName: string, me: { id: string; name: string; presence: string } | null) {
  const [members, setMembers] = React.useState<Record<string, any[]>>({});
  React.useEffect(() => {
    if (!me) return;
    const supa = createSupabaseBrowserClient();
    const ch = supa.channel(channelName, { config: { presence: { key: me.id } } });
    ch.on("presence", { event: "sync" }, () => setMembers(ch.presenceState()));
    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        await ch.track({ id: me.id, name: me.name, presence: me.presence, at: new Date().toISOString() });
      }
    });
    return () => { supa.removeChannel(ch); };
  }, [channelName, me?.id, me?.name, me?.presence]);
  return members;
}
