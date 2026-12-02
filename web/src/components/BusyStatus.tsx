import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { EVENT_COLUMNS, type CalEvent, type Calendar } from "@/lib/types";
import { fmtTime } from "@/lib/time";
import { statusByPerson } from "@/lib/busy";

function whenLabel(d: Date) {
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? `at ${fmtTime(d)}` : `${d.toLocaleDateString(undefined, { weekday: "short" })} ${fmtTime(d)}`;
}

/**
 * Busy / free right now for each person (calendar), independent of the page
 * being viewed. `version` changes whenever the parent reloads events (realtime).
 */
export default function BusyStatus({
  people,
  spanning,
  version,
}: {
  people: Calendar[];
  spanning: Set<string>;
  version: unknown;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [all, setAll] = useState<CalEvent[]>([]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const from = new Date(Date.now() - 86400_000).toISOString();
    const to = new Date(Date.now() + 2 * 86400_000).toISOString();
    supabase.from("events").select(EVENT_COLUMNS).lt("start_at", to).gt("end_at", from)
      .then(({ data }: { data: unknown }) => data && setAll(data as CalEvent[]));
  }, [version]);

  if (!people.length) return null;
  const rows = statusByPerson(all, people, spanning, now);
  return (
    <div className="rounded-xl border border-line p-3 text-sm">
      <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Right now</div>
      <ul className="space-y-1.5">
        {rows.map(({ calendar, busyUntil, current, next }) => (
          <li key={calendar.id} className="flex items-start gap-2">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: calendar.color }} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1.5">
                <span className="truncate font-medium">{calendar.name}</span>
                {busyUntil ? (
                  <span className="shrink-0 text-xs font-semibold text-red-600">Busy until {fmtTime(new Date(busyUntil))}</span>
                ) : (
                  <span className="shrink-0 text-xs font-semibold text-green-600">Free</span>
                )}
              </div>
              <div className="truncate text-xs text-muted">
                {busyUntil
                  ? current.map((e) => e.title).join(", ")
                  : next
                    ? `Next: ${next.title} ${whenLabel(new Date(next.start_at))}`
                    : "Nothing coming up"}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
