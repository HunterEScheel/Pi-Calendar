import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { mapsUrl, type Calendar, type Location } from "@/lib/types";
import type { DayPick, DayWhere } from "@/lib/where";
import { addDays, parseDate, toDateString } from "@/lib/time";
import { groupTrips, type Trip } from "@/lib/trips";

function fmtRange(first: string, last: string) {
  const f = parseDate(first);
  const l = parseDate(last);
  const opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };
  if (first === last) return f.toLocaleDateString(undefined, opts);
  const sameMonth = f.getMonth() === l.getMonth();
  return `${f.toLocaleDateString(undefined, opts)} – ${l.toLocaleDateString(undefined, sameMonth ? { weekday: "short", day: "numeric" } : opts)}`;
}

/** Sidebar card: where everyone is today, plus the next few trips (next 120 days). */
export default function UpcomingTrips({
  locations,
  people,
  whereOn,
  version,
  onPick,
}: {
  locations: Location[];
  people: Calendar[];
  whereOn: (d: Date, calendarId?: string | null) => DayWhere;
  version: unknown;
  onPick?: (d: Date) => void;
}) {
  const [trips, setTrips] = useState<Trip[]>([]);

  useEffect(() => {
    const from = toDateString(new Date());
    const to = toDateString(addDays(new Date(), 120));
    supabase.from("day_locations").select("day, calendar_id, location_id").gte("day", from).lte("day", to)
      .then(({ data }: { data: DayPick[] | null }) => setTrips(groupTrips(data ?? [], new Map(locations.map((l) => [l.id, l])))));
  }, [locations, version]);

  const today = new Date();
  const summary = whereOn(today);
  const here = summary.location;
  const nameOf = (id: string) => people.find((c) => c.id === id)?.name;
  const whoLabel = (ids: string[]) => {
    const names = ids.map(nameOf).filter(Boolean) as string[];
    if (names.length === people.length && people.length > 1) return null; // everyone: no label
    return names.length <= 2 ? names.join(" & ") : `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`;
  };
  const visibleTrips = trips
    .map((t) => ({ ...t, calendarIds: t.calendarIds.filter((id) => nameOf(id)) }))
    .filter((t) => t.calendarIds.length);

  return (
    <div className="rounded-xl border border-line p-3 text-sm">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">Where we are</div>
      <div className="mt-1 flex items-center gap-2 font-medium">
        {here ? (
          <>
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: here.color }} />
            {summary.isDefault ? "⌂" : "✈"} {here.name}
            {here.address && <MapLink address={here.address} />}
          </>
        ) : summary.mixed ? (
          <span>↔ Split up today</span>
        ) : (
          <span className="text-muted">No locations yet</span>
        )}
      </div>
      {summary.mixed &&
        people.map((c) => {
          const w = whereOn(today, c.id);
          return (
            <div key={c.id} className="mt-0.5 flex items-center gap-2 text-xs">
              <span className="h-2 w-2 rounded-full" style={{ background: c.color }} />
              <span className="font-medium">{c.name}:</span>
              <span style={{ color: w.isDefault ? undefined : w.location?.color }}>
                {w.isDefault ? "⌂" : "✈"} {w.location?.name ?? "?"}
              </span>
              {w.location?.address && <MapLink address={w.location.address} />}
            </div>
          );
        })}
      {visibleTrips.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-line pt-2">
          {visibleTrips.slice(0, 5).map((t) => (
            <li key={`${t.location.id}-${t.first}-${t.calendarIds.join()}`}>
              <button
                className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-line disabled:hover:bg-transparent"
                disabled={!onPick}
                onClick={() => onPick?.(parseDate(t.first))}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.location.color }} />
                <span className="min-w-0 flex-1 truncate">
                  {whoLabel(t.calendarIds) && <span className="text-muted">{whoLabel(t.calendarIds)} · </span>}
                  {t.location.name}
                </span>
                <span className="shrink-0 text-xs text-muted">{fmtRange(t.first, t.last)}</span>
              </button>
              {t.location.address && (
                <div className="truncate pl-5 text-[11px] text-muted">
                  <a href={mapsUrl(t.location.address)} target="_blank" rel="noreferrer" className="hover:text-accent hover:underline" title="Open in maps">
                    {t.location.address}
                  </a>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {visibleTrips.length === 0 && here && <p className="mt-1 text-xs text-muted">No trips planned.</p>}
    </div>
  );
}

function MapLink({ address }: { address: string }) {
  return (
    <a
      href={mapsUrl(address)}
      target="_blank"
      rel="noreferrer"
      className="ml-auto shrink-0 text-xs font-normal text-accent hover:underline"
      title={address}
    >
      Map
    </a>
  );
}
