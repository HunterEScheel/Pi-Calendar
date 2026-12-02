import { useEffect, useMemo, useRef, useState } from "react";
import type { CalEvent, Calendar } from "@/lib/types";
import { addDays, eventBounds, fmtTime, sameDay } from "@/lib/time";
import { layoutOverlaps } from "@/lib/layout";
import { placeInLanes } from "@/lib/lanes";
import { calendarsOf } from "@/lib/types";
import type { DayWhere } from "@/lib/locations";
import LocationChip from "./LocationChip";

const HOUR_PX = 48;

export function eventColor(e: CalEvent, cal?: Calendar) {
  return e.color ?? cal?.color ?? "#4285f4";
}

export default function TimeGrid({
  days,
  events,
  calById,
  onSelect,
  onCreate,
  whereOn,
  onPickLocation,
  lanes,
}: {
  days: Date[];
  events: CalEvent[];
  calById: Map<string, Calendar>;
  onSelect: (e: CalEvent) => void;
  onCreate: (start: Date, allDay?: boolean, calendarId?: string) => void;
  /** When set, each day is split into one column per calendar (in this order). */
  lanes?: Calendar[];
  whereOn: (d: Date, calendarId?: string | null) => DayWhere;
  onPickLocation?: (d: Date, calendarId?: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    scroller.current?.scrollTo({ top: HOUR_PX * 7 });
  }, []);

  const order = (e: CalEvent) => calById.get(e.calendar_id)?.sort_order ?? 0;

  const { allDayByDay, timedByDay } = useMemo(() => {
    const allDayByDay = days.map(() => [] as CalEvent[]);
    const timedByDay = days.map(() => [] as { e: CalEvent; s: number; en: number }[]);
    for (const e of events) {
      const { start, end } = eventBounds(e);
      days.forEach((d, i) => {
        const ds = d.getTime();
        const de = addDays(d, 1).getTime();
        if (start.getTime() >= de || end.getTime() <= ds) return;
        if (e.all_day) allDayByDay[i].push(e);
        else timedByDay[i].push({ e, s: Math.max(start.getTime(), ds), en: Math.min(end.getTime(), de) });
      });
    }
    return { allDayByDay, timedByDay };
  }, [days, events]);

  const hasAllDay = allDayByDay.some((l) => l.length);

  return (
    <div className="flex h-full flex-col">
      {/* Day headers + all-day strip */}
      <div className="flex border-b border-line bg-panel">
        <div className="w-12 shrink-0" />
        {days.map((d, i) => {
          const today = sameDay(d, now);
          return (
            <div key={i} className="min-w-0 flex-1 border-l-2 border-day-line">
              <div className="py-1.5 text-center">
                <div className={`text-[11px] uppercase ${today ? "text-accent" : "text-muted"}`}>
                  {d.toLocaleDateString(undefined, { weekday: "short" })}
                </div>
                <div
                  className={`mx-auto grid h-8 w-8 place-items-center rounded-full text-lg ${today ? "bg-accent text-white" : ""}`}
                >
                  {d.getDate()}
                </div>
                <div className="mt-0.5 flex justify-center px-1">
                  <LocationChip where={whereOn(d)} onClick={onPickLocation ? () => onPickLocation(d) : undefined} />
                </div>
              </div>
              {lanes && lanes.length > 0 && (
                <div className="flex border-t border-line">
                  {lanes.map((c, li) => {
                    const mine = whereOn(d, c.id);
                    // Show a person's location when it differs from the day's (or people are split up).
                    const elsewhere = mine.location?.id !== whereOn(d).location?.id;
                    return (
                      <div
                        key={c.id}
                        className={`min-w-0 flex-1 px-1 pb-0.5 pt-1 text-center ${li ? "border-l border-line" : ""}`}
                        style={{ boxShadow: `inset 0 3px 0 ${c.color}` }}
                      >
                        <button
                          type="button"
                          disabled={!onPickLocation}
                          onClick={() => onPickLocation?.(d, c.id)}
                          className="block w-full truncate text-[10px] font-medium enabled:hover:underline"
                          title={onPickLocation ? `Set where ${c.name} will be` : c.name}
                        >
                          {c.name}
                        </button>
                        {elsewhere && (
                          <div className="flex justify-center">
                            <LocationChip compact where={mine} onClick={onPickLocation ? () => onPickLocation(d, c.id) : undefined} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {hasAllDay && (
                <div className="min-h-6 space-y-0.5 px-0.5 pb-1" onDoubleClick={() => onCreate(d, true)}>
                  {allDayByDay[i].map((e) => (
                    <button
                      key={e.id}
                      onClick={() => onSelect(e)}
                      className={`block w-full truncate rounded px-1.5 py-0.5 text-left text-xs text-white ${e.completed_at ? "line-through opacity-60" : ""}`}
                      style={{ background: eventColor(e, calById.get(e.calendar_id)) }}
                    >
                      {e.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Hour grid */}
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="flex" style={{ height: HOUR_PX * 24 }}>
          <div className="relative w-12 shrink-0">
            {Array.from({ length: 23 }, (_, h) => (
              <div key={h} className="absolute right-1.5 -translate-y-1/2 text-[10px] text-muted" style={{ top: (h + 1) * HOUR_PX }}>
                {fmtTime(new Date(2000, 0, 1, h + 1)).replace(":00", "")}
              </div>
            ))}
          </div>
          {days.map((d, i) => {
            // One lane per calendar (1/3-day views), or a single shared lane.
            const laneIds = lanes && lanes.length ? lanes.map((c) => c.id) : [null];
            const L = laneIds.length;
            const laned = L > 1 || laneIds[0] !== null;
            const spanning = new Set([...calById.values()].filter((c) => c.spans_all).map((c) => c.id));
            // Multi-calendar events (and "All columns" calendars like Everyone) span their
            // calendars' columns and are drawn underneath; single-calendar events sit on top.
            const placed = laned
              ? placeInLanes(
                  timedByDay[i],
                  laneIds as string[],
                  (x) => calendarsOf(x.e),
                  spanning,
                  (x) => ({ start: x.s, end: x.en }),
                  (a, b) => order(a.e) - order(b.e),
                )
              : layoutOverlaps(timedByDay[i], (x) => ({ start: x.s, end: x.en }), (a, b) => order(a.e) - order(b.e))
                  .map((p) => ({ item: p.item, x0: p.col / p.cols, x1: (p.col + 1) / p.cols, under: false }));
            const dayStart = d.getTime();
            return (
              <div
                key={i}
                className="relative min-w-0 flex-1 border-l-2 border-day-line"
                onClick={(ev) => {
                  if (ev.target !== ev.currentTarget) return;
                  const y = ev.nativeEvent.offsetY;
                  const mins = Math.floor((y / HOUR_PX) * 2) * 30;
                  // Clicking inside a calendar's lane creates the event on that calendar.
                  const li = Math.min(L - 1, Math.floor((ev.nativeEvent.offsetX / ev.currentTarget.clientWidth) * L));
                  onCreate(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, mins), false, laneIds[li] ?? undefined);
                }}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-line" style={{ top: h * HOUR_PX }} />
                ))}
                {L > 1 &&
                  laneIds.slice(1).map((lid, li) => (
                    <div
                      key={lid}
                      className="pointer-events-none absolute inset-y-0 border-l border-dashed border-line"
                      style={{ left: `${((li + 1) / L) * 100}%` }}
                    />
                  ))}
                {placed.map(({ item: { e, s, en }, x0, x1, under }) => {
                  const top = ((s - dayStart) / 3600_000) * HOUR_PX;
                  const height = Math.max(((en - s) / 3600_000) * HOUR_PX - 2, 18);
                  const color = eventColor(e, calById.get(e.calendar_id));
                  const short = height < 36;
                  return (
                    <button
                      key={`${e.id}-${x0}`}
                      onClick={() => onSelect(e)}
                      className={`absolute overflow-hidden rounded-md border border-white/40 px-1.5 py-0.5 text-left text-xs leading-tight text-white shadow-sm hover:z-10 hover:brightness-110 ${e.completed_at ? "opacity-55" : ""} ${e.transparency === "transparent" ? "bg-stripes" : ""}`}
                      style={{
                        top,
                        height,
                        left: `calc(${x0 * 100}% + 1px)`,
                        width: `calc(${(x1 - x0) * 100}% - 3px)`,
                        zIndex: under ? 1 : 2,
                        ...(under ? { opacity: e.completed_at ? 0.4 : 0.85 } : { boxShadow: "0 0 0 1px var(--panel)" }),
                        background: color,
                      }}
                      title={e.title}
                    >
                      <div className={`truncate font-medium ${e.completed_at ? "line-through" : ""}`}>
                        {e.completed_at && "✓ "}
                        <CalendarDots e={e} calById={calById} />
                        {e.title}
                        {short && <span className="font-normal opacity-90">, {fmtTime(new Date(e.start_at))}</span>}
                      </div>
                      {!short && (
                        <div className="truncate opacity-90">
                          {fmtTime(new Date(e.start_at))} – {fmtTime(new Date(e.end_at))}
                        </div>
                      )}
                      {!short && height > 54 && e.location && <div className="truncate opacity-80">{e.location}</div>}
                    </button>
                  );
                })}
                {sameDay(d, now) && (
                  <div
                    className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-now"
                    style={{ top: ((now.getTime() - dayStart) / 3600_000) * HOUR_PX }}
                  >
                    <div className="-mt-[5px] -ml-[5px] h-2 w-2 rounded-full bg-now" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Small color dots for an event's extra calendars (its main calendar is the block color). */
export function CalendarDots({ e, calById }: { e: CalEvent; calById: Map<string, Calendar> }) {
  const extra = (e.also_calendar_ids ?? []).map((id) => calById.get(id)).filter((c): c is Calendar => Boolean(c));
  if (!extra.length) return null;
  return (
    <span className="mr-1 inline-flex gap-0.5 align-middle">
      {extra.map((c) => (
        <span key={c.id} className="inline-block h-2 w-2 rounded-full border border-white/70" style={{ background: c.color }} title={c.name} />
      ))}
    </span>
  );
}
