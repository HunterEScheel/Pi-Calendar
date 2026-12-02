import type { CalEvent, Calendar } from "@/lib/types";
import { addDays, eventBounds, fmtTime, sameDay } from "@/lib/time";
import { CalendarDots, eventColor } from "./TimeGrid";
import type { DayWhere } from "@/lib/locations";
import LocationChip from "./LocationChip";

const MAX_PER_CELL = 3;

export default function MonthGrid({
  days,
  anchor,
  events,
  calById,
  onSelect,
  onCreate,
  onPickDay,
  whereOn,
  onPickLocation,
  people = [],
}: {
  days: Date[];
  anchor: Date;
  events: CalEvent[];
  calById: Map<string, Calendar>;
  onSelect: (e: CalEvent) => void;
  onCreate: (d: Date) => void;
  onPickDay: (d: Date) => void;
  whereOn: (d: Date, calendarId?: string | null) => DayWhere;
  onPickLocation?: (d: Date, calendarId?: string) => void;
  /** People (calendars) whose own location is marked when it differs from the household's. */
  people?: Calendar[];
}) {
  const today = new Date();
  const byDay = days.map((d) => {
    const ds = d.getTime();
    const de = addDays(d, 1).getTime();
    return events
      .filter((e) => {
        const { start, end } = eventBounds(e);
        return start.getTime() < de && end.getTime() > ds;
      })
      .sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start_at.localeCompare(b.start_at));
  });

  return (
    <div className="flex h-full flex-col">
      <div className="grid grid-cols-7 border-b border-line bg-panel text-center text-[11px] uppercase text-muted">
        {days.slice(0, 7).map((d, i) => (
          <div key={i} className="py-1.5">{d.toLocaleDateString(undefined, { weekday: "short" })}</div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {days.map((d, i) => {
          const list = byDay[i];
          const out = d.getMonth() !== anchor.getMonth();
          const where = whereOn(d);
          const away = Boolean(where.location && !where.isDefault);
          return (
            <div
              key={i}
              className={`min-h-0 overflow-hidden border-b border-l border-line p-0.5 ${out ? "bg-black/[0.02] text-muted" : ""}`}
              // Away days get a light wash of the location's color so trips stand out at a glance.
              style={away ? { background: `${where.location!.color}14`, boxShadow: `inset 0 3px 0 ${where.location!.color}` } : undefined}
              onDoubleClick={() => onCreate(d)}
            >
              <div className="mb-0.5 flex items-center gap-1">
                <button
                  onClick={() => onPickDay(d)}
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs ${sameDay(d, today) ? "bg-accent text-white" : "hover:bg-line"}`}
                >
                  {d.getDate()}
                </button>
                <div className="min-w-0 flex-1">
                  {(away || onPickLocation) && (
                    <LocationChip compact where={where} onClick={onPickLocation ? () => onPickLocation(d) : undefined} />
                  )}
                </div>
                {/* People somewhere other than the household that day: their color, the place in the tooltip. */}
                {people
                  .map((c) => ({ c, w: whereOn(d, c.id) }))
                  .filter(({ w }) => w.location?.id !== where.location?.id)
                  .map(({ c, w }) => (
                    <button
                      key={c.id}
                      type="button"
                      disabled={!onPickLocation}
                      onClick={() => onPickLocation?.(d, c.id)}
                      className="h-2.5 w-2.5 shrink-0 rounded-full ring-2"
                      style={{ background: c.color, ["--tw-ring-color" as string]: w.location?.color ?? "#999" }}
                      title={`${c.name}: ${w.location?.name ?? "?"}`}
                    />
                  ))}
              </div>
              {list.slice(0, MAX_PER_CELL).map((e) => {
                const color = eventColor(e, calById.get(e.calendar_id));
                return (
                  <button
                    key={e.id}
                    onClick={() => onSelect(e)}
                    className={`flex w-full items-center gap-1 truncate rounded px-1 text-left text-[11px] leading-5 ${e.completed_at ? "line-through opacity-60" : ""}`}
                    style={e.all_day ? { background: color, color: "white" } : undefined}
                  >
                    {!e.all_day && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} />}
                    {!e.all_day && <span className="hidden text-muted sm:inline">{fmtTime(new Date(e.start_at))}</span>}
                    <span className="truncate"><CalendarDots e={e} calById={calById} />{e.title}</span>
                  </button>
                );
              })}
              {list.length > MAX_PER_CELL && (
                <button onClick={() => onPickDay(d)} className="px-1 text-[11px] text-muted hover:underline">
                  +{list.length - MAX_PER_CELL} more
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
