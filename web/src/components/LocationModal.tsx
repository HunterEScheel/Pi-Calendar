import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { SAME_AS_EVERYONE, setDaysLocation, type DayWhere } from "@/lib/locations";
import { LOCATION_COLUMNS, PALETTE, type Calendar, type Location } from "@/lib/types";
import { addDays, parseDate, toDateString } from "@/lib/time";

/**
 * Admin dialog: set where everyone (or particular people) will be for a day or
 * a range of days, e.g. a weekend trip, or "the kids are at Grandma's".
 */
export default function LocationModal({
  day,
  initialWho,
  people,
  whereOn,
  locations,
  defaultLocation,
  onClose,
  onSaved,
}: {
  day: Date;
  initialWho: string | null; // calendar id, or null = everyone
  people: Calendar[];
  whereOn: (d: Date, calendarId?: string | null) => DayWhere;
  locations: Location[];
  defaultLocation: Location | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [from, setFrom] = useState(toDateString(day));
  const [to, setTo] = useState(toDateString(day));
  // Who: [] = everyone (the household), otherwise these people.
  const [who, setWho] = useState<string[]>(initialWho ? [initialWho] : []);
  const initial = whereOn(day, initialWho);
  const [locationId, setLocationId] = useState<string | null>(
    initialWho && !initial.personal ? SAME_AS_EVERYONE : initial.location?.id ?? defaultLocation?.id ?? null,
  );
  const [list, setList] = useState(locations);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Friday..Sunday around the chosen day (weekday -> the coming weekend).
  const weekend = () => {
    const d = parseDate(from);
    const toFri = (5 - d.getDay() + 7) % 7;
    const fri = d.getDay() === 6 ? addDays(d, -1) : d.getDay() === 0 ? addDays(d, -2) : addDays(d, toFri);
    setFrom(toDateString(fri));
    setTo(toDateString(addDays(fri, 2)));
  };

  const addLocation = async () => {
    const name = newName.trim();
    if (!name) return;
    setError(null);
    const { data, error } = await supabase.from("locations")
      .insert({ name, color: PALETTE[(list.length + 1) % PALETTE.length], is_default: list.length === 0, sort_order: list.length })
      .select(LOCATION_COLUMNS).single();
    if (error) return setError(error.message.includes("duplicate") ? "That location already exists." : error.message);
    setList((l) => [...l, data as Location]);
    setLocationId((data as Location).id);
    setNewName("");
  };

  const save = async () => {
    if (to < from) return setError("End date is before start date");
    setBusy(true);
    setError(null);
    try {
      const def = list.find((l) => l.is_default)?.id ?? null;
      await setDaysLocation(from, to, locationId!, def, who.length ? who : [null]);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const days = Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86400_000) + 1;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-t-2xl bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold">{who.length ? "Where will they be?" : "Where will we be?"}</h2>

        {people.length > 0 && (
          <div className="mt-3">
            <div className="mb-1 text-xs text-muted">Who</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => {
                  setWho([]);
                  if (locationId === SAME_AS_EVERYONE) setLocationId(whereOn(day).location?.id ?? defaultLocation?.id ?? null);
                }}
                className={`rounded-full border px-3 py-1 text-sm ${who.length === 0 ? "border-accent bg-accent/15 font-medium" : "border-line text-muted"}`}
              >
                Everyone
              </button>
              {people.map((c) => {
                const on = who.includes(c.id);
                return (
                  <button
                    key={c.id}
                    onClick={() => setWho((w) => (on ? w.filter((x) => x !== c.id) : [...w, c.id]))}
                    className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${on ? "font-medium" : "border-line text-muted"}`}
                    style={on ? { borderColor: c.color, background: `${c.color}22` } : undefined}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: c.color }} />
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="text-xs text-muted">
            From
            <input type="date" value={from} onChange={(e) => {
              if (!e.target.value) return;
              setFrom(e.target.value);
              if (to < e.target.value) setTo(e.target.value);
            }} />
          </label>
          <label className="text-xs text-muted">
            To
            <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
          </label>
        </div>
        <div className="mt-2 flex gap-2 text-xs">
          <button className="rounded-full border border-line px-3 py-1 hover:bg-line" onClick={() => setTo(from)}>Just this day</button>
          <button className="rounded-full border border-line px-3 py-1 hover:bg-line" onClick={weekend}>That weekend (Fri–Sun)</button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {who.length > 0 && (
            <button
              onClick={() => setLocationId(SAME_AS_EVERYONE)}
              className={`rounded-full border px-3 py-1.5 text-sm ${locationId === SAME_AS_EVERYONE ? "border-accent bg-accent/15 font-medium" : "border-line"}`}
              title="Follow the household's location on these days"
            >
              Same as everyone
            </button>
          )}
          {list.map((l) => {
            const on = l.id === locationId;
            return (
              <button
                key={l.id}
                onClick={() => setLocationId(l.id)}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${on ? "font-medium" : "border-line"}`}
                style={on ? { borderColor: l.color, background: `${l.color}26` } : undefined}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: l.color }} />
                {l.is_default ? "⌂ " : ""}{l.name}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addLocation()}
            placeholder={list.length ? "New location…" : "Add your first location (e.g. Home)"}
            maxLength={120}
          />
          <button className="shrink-0 rounded-lg border border-line px-3 text-sm hover:bg-line disabled:opacity-50" disabled={!newName.trim()} onClick={addLocation}>
            Add
          </button>
        </div>

        {error && <p className="mt-3 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{error}</p>}

        <div className="mt-4 flex items-center gap-2">
          <button disabled={busy || !locationId} onClick={save} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {busy ? "Saving…" : `Save ${days} day${days === 1 ? "" : "s"}`}
          </button>
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm hover:bg-line">Cancel</button>
        </div>
      </div>
    </div>
  );
}
