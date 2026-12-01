"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";
import { EVENT_COLUMNS, calendarName, type CalEvent, type Calendar } from "@/lib/types";
import { addDays, fmtRangeTitle, startOfDay, stepAnchor, viewRange, type View } from "@/lib/time";
import TimeGrid from "./TimeGrid";
import MonthGrid from "./MonthGrid";
import EventModal, { type Draft } from "./EventModal";
import Assistant from "./Assistant";
import BusyStatus from "./BusyStatus";

const CAL_COLUMNS =
  "id, google_calendar_id, summary, display_name, description, color, time_zone, access_role, is_primary, show_on_web, show_on_pi, sync_enabled, sort_order, last_synced_at";

export default function CalendarApp({
  userId,
  email,
  initialCalendars,
}: {
  userId: string;
  email: string;
  initialCalendars: Calendar[];
}) {
  const supabase = supabaseBrowser();
  const [calendars, setCalendars] = useState<Calendar[]>(initialCalendars);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [selected, setSelected] = useState<CalEvent | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sidebar, setSidebar] = useState(false);
  const [assistant, setAssistant] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Narrow screens default to 3-day.
  useEffect(() => {
    if (window.innerWidth < 768) setView("3day");
  }, []);

  const range = useMemo(() => viewRange(view, anchor), [view, anchor]);
  const calById = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const visibleIds = useMemo(() => new Set(calendars.filter((c) => c.show_on_web).map((c) => c.id)), [calendars]);
  const visibleEvents = useMemo(() => events.filter((e) => visibleIds.has(e.calendar_id)), [events, visibleIds]);

  const loadCalendars = useCallback(async () => {
    const { data } = await supabase.from("calendars").select(CAL_COLUMNS).order("sort_order").order("summary");
    if (data) setCalendars(data as Calendar[]);
  }, [supabase]);

  const loadEvents = useCallback(async () => {
    // ±1 day slack so all-day rows (stored at UTC midnight) are never cut off by the local offset.
    const from = addDays(range.start, -1).toISOString();
    const to = addDays(range.end, 1).toISOString();
    const { data } = await supabase.from("events").select(EVENT_COLUMNS)
      .lt("start_at", to).gt("end_at", from).order("start_at").limit(2000);
    if (data) setEvents(data as CalEvent[]);
  }, [supabase, range.start, range.end]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  // Live updates: any change to this user's rows refetches (debounced).
  const loadRef = useRef(loadEvents);
  loadRef.current = loadEvents;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const bump = () => {
      clearTimeout(t);
      t = setTimeout(() => loadRef.current(), 300);
    };
    const ch = supabase
      .channel(`user-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "events", filter: `user_id=eq.${userId}` }, bump)
      .on("postgres_changes", { event: "*", schema: "public", table: "calendars", filter: `user_id=eq.${userId}` }, () => {
        loadCalendars();
        bump();
      })
      .subscribe();
    const onVisible = () => document.visibilityState === "visible" && bump();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(ch);
    };
  }, [supabase, userId, loadCalendars]);

  const toggleWeb = async (c: Calendar) => {
    setCalendars((cs) => cs.map((x) => (x.id === c.id ? { ...x, show_on_web: !x.show_on_web } : x)));
    await supabase.from("calendars").update({ show_on_web: !c.show_on_web }).eq("id", c.id);
  };

  const toggleComplete = async (e: CalEvent) => {
    const completed_at = e.completed_at ? null : new Date().toISOString();
    setEvents((es) => es.map((x) => (x.id === e.id ? { ...x, completed_at } : x)));
    setSelected((s) => (s?.id === e.id ? { ...s, completed_at } : s));
    await supabase.from("events").update({ completed_at }).eq("id", e.id);
  };

  const syncNow = async () => {
    setSyncing(true);
    try {
      await fetch("/api/sync", { method: "POST" });
      await Promise.all([loadCalendars(), loadEvents()]);
    } finally {
      setSyncing(false);
    }
  };

  const newEventAt = (start: Date, allDay = false) => {
    const writable = calendars.filter((c) => c.access_role === "owner" || c.access_role === "writer");
    const cal = writable.find((c) => c.is_primary) ?? writable[0];
    if (!cal) return;
    setDraft({
      calendarId: cal.id,
      title: "",
      allDay,
      start,
      end: allDay ? addDays(start, 1) : new Date(start.getTime() + 3600_000),
      location: "",
      description: "",
    });
  };

  const title = fmtRangeTitle(view, range.start, range.end);

  return (
    <div className="flex h-dvh flex-col">
      {/* Top bar */}
      <header className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <button className="rounded-lg px-2 py-1 hover:bg-line md:hidden" onClick={() => setSidebar((s) => !s)} aria-label="Menu">☰</button>
        <div className="hidden h-8 w-8 place-items-center rounded-lg bg-accent font-bold text-white md:grid">π</div>
        <button className="rounded-lg border border-line px-3 py-1 text-sm hover:bg-line" onClick={() => setAnchor(startOfDay(new Date()))}>Today</button>
        <button className="rounded-lg px-2 py-1 hover:bg-line" onClick={() => setAnchor((a) => stepAnchor(view, a, -1))} aria-label="Previous">‹</button>
        <button className="rounded-lg px-2 py-1 hover:bg-line" onClick={() => setAnchor((a) => stepAnchor(view, a, 1))} aria-label="Next">›</button>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold md:text-lg">{title}</h1>
        <select className="!w-auto text-sm" value={view} onChange={(e) => setView(e.target.value as View)}>
          <option value="day">Day</option>
          <option value="3day">3 days</option>
          <option value="week">Week</option>
          <option value="month">Month</option>
        </select>
        <button
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
          onClick={() => setAssistant((a) => !a)}
        >
          ✦ Ask AI
        </button>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* Sidebar */}
        <aside
          className={`${sidebar ? "flex" : "hidden"} absolute inset-y-0 left-0 z-30 w-64 flex-col gap-4 overflow-y-auto border-r border-line bg-panel p-4 md:static md:flex`}
        >
          <button
            className="rounded-xl bg-accent px-4 py-2 font-medium text-white shadow-sm hover:opacity-90"
            onClick={() => {
              const now = new Date();
              now.setMinutes(0, 0, 0);
              now.setHours(now.getHours() + 1);
              newEventAt(now);
              setSidebar(false);
            }}
          >
            + Create
          </button>
          <BusyStatus visibleIds={visibleIds} version={events} />
          <div>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">My calendars</h2>
            {calendars.length === 0 && <p className="text-sm text-muted">Syncing your calendars…</p>}
            <ul className="space-y-1">
              {calendars.map((c) => (
                <li key={c.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-sm hover:bg-line">
                    <input
                      type="checkbox"
                      className="!w-4 h-4 !p-0"
                      style={{ accentColor: c.color }}
                      checked={c.show_on_web}
                      onChange={() => toggleWeb(c)}
                    />
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
                    <span className="truncate">{calendarName(c)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-auto space-y-2 text-sm">
            <button className="w-full rounded-lg border border-line px-3 py-1.5 hover:bg-line disabled:opacity-50" onClick={syncNow} disabled={syncing}>
              {syncing ? "Syncing…" : "↻ Sync now"}
            </button>
            <Link href="/settings" className="block w-full rounded-lg border border-line px-3 py-1.5 text-center hover:bg-line">
              ⚙ Calendars &amp; devices
            </Link>
            <form action="/auth/signout" method="post">
              <button className="w-full truncate px-3 py-1 text-xs text-muted hover:underline">Sign out {email}</button>
            </form>
          </div>
        </aside>
        {sidebar && <div className="absolute inset-0 z-20 bg-black/30 md:hidden" onClick={() => setSidebar(false)} />}

        {/* Main view */}
        <main className="min-w-0 flex-1 overflow-hidden">
          {view === "month" ? (
            <MonthGrid
              days={range.days}
              anchor={anchor}
              events={visibleEvents}
              calById={calById}
              onSelect={setSelected}
              onCreate={(d) => newEventAt(d, true)}
              onPickDay={(d) => {
                setAnchor(d);
                setView("day");
              }}
            />
          ) : (
            <TimeGrid days={range.days} events={visibleEvents} calById={calById} onSelect={setSelected} onCreate={newEventAt} />
          )}
        </main>

        {assistant && <Assistant onClose={() => setAssistant(false)} onChanged={loadEvents} />}
      </div>

      {(selected || draft) && (
        <EventModal
          event={selected}
          draft={draft}
          calendars={calendars}
          onClose={() => {
            setSelected(null);
            setDraft(null);
          }}
          onToggleComplete={toggleComplete}
          onSaved={() => {
            setSelected(null);
            setDraft(null);
            loadEvents();
          }}
        />
      )}
    </div>
  );
}
