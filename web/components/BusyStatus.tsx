"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { EVENT_COLUMNS, type CalEvent } from "@/lib/types";
import { fmtTime } from "@/lib/time";

/**
 * At-a-glance "busy / free" chip for right now, independent of the page being viewed.
 * `version` changes whenever the parent reloads events (realtime), triggering a refetch.
 */
export default function BusyStatus({ visibleIds, version }: { visibleIds: Set<string>; version: unknown }) {
  const [now, setNow] = useState(() => Date.now());
  const [all, setAll] = useState<CalEvent[]>([]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const from = new Date(Date.now() - 86400_000).toISOString();
    const to = new Date(Date.now() + 2 * 86400_000).toISOString();
    supabaseBrowser().from("events").select(EVENT_COLUMNS).lt("start_at", to).gt("end_at", from)
      .then(({ data }: { data: unknown }) => data && setAll(data as CalEvent[]));
  }, [version]);
  const events = all.filter((e) => visibleIds.has(e.calendar_id));

  const busy = events.filter((e) => !e.all_day && e.transparency !== "transparent");
  const current = busy.filter((e) => Date.parse(e.start_at) <= now && Date.parse(e.end_at) > now);
  const next = busy
    .filter((e) => Date.parse(e.start_at) > now)
    .sort((a, b) => a.start_at.localeCompare(b.start_at))[0];

  if (current.length) {
    const until = new Date(Math.max(...current.map((e) => Date.parse(e.end_at))));
    return (
      <div className="rounded-xl bg-red-500/10 p-3 text-sm">
        <div className="font-semibold text-red-600">● Busy until {fmtTime(until)}</div>
        <div className="truncate text-muted">{current.map((e) => e.title).join(", ")}</div>
      </div>
    );
  }
  return (
    <div className="rounded-xl bg-green-500/10 p-3 text-sm">
      <div className="font-semibold text-green-600">● Free now</div>
      {next && (
        <div className="truncate text-muted">
          Next: {next.title} at {fmtTime(new Date(next.start_at))}
        </div>
      )}
    </div>
  );
}
