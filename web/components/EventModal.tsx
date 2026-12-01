"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { CalEvent, Calendar } from "@/lib/types";
import { addDays, eventBounds, fmtTime, localTimeZone, parseDate, toDateString, toLocalInput } from "@/lib/time";
import RecurrencePicker from "./RecurrencePicker";
import { describeRRule } from "@/lib/recurrence";

export interface Draft {
  id?: string;
  seriesId?: string | null;
  calendarId: string;
  title: string;
  allDay: boolean;
  start: Date;
  end: Date; // exclusive for all-day
  location: string;
  description: string;
  rrule: string | null;
  free?: boolean;
}

type Pending = { kind: "save" } | { kind: "delete" };

export default function EventModal({
  event,
  draft: initialDraft,
  calendars,
  isAdmin,
  onClose,
  onSaved,
  onToggleComplete,
}: {
  event: CalEvent | null;
  draft: Draft | null;
  calendars: Calendar[];
  isAdmin: boolean;
  onClose: () => void;
  onSaved: () => void;
  onToggleComplete: (e: CalEvent) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(initialDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState(event?.notes ?? "");
  const [seriesRule, setSeriesRule] = useState<string | null>(null);
  const [askScope, setAskScope] = useState<Pending | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Recurring event: fetch its rule for display / editing.
  useEffect(() => {
    if (!event?.series_id) return;
    supabaseBrowser().from("event_series").select("rrule").eq("id", event.series_id).single()
      .then(({ data }: { data: { rrule: string } | null }) => setSeriesRule(data?.rrule ?? null));
  }, [event?.series_id]);

  const cal = event ? calendars.find((c) => c.id === event.calendar_id) : undefined;
  const isSeries = Boolean(event?.series_id);

  const startEdit = () => {
    if (!event) return;
    const { start, end } = eventBounds(event);
    setDraft({
      id: event.id,
      seriesId: event.series_id,
      calendarId: event.calendar_id,
      title: event.title,
      allDay: event.all_day,
      start,
      end,
      location: event.location ?? "",
      description: event.description ?? "",
      rrule: seriesRule,
      free: event.transparency === "transparent",
    });
  };

  const save = async (scope: "this" | "all" = "this") => {
    if (!draft) return;
    if (!draft.title.trim()) return setError("Add a title");
    if (draft.end <= draft.start) return setError("End must be after start");
    if (draft.seriesId && !askScope) {
      // A changed repeat rule only makes sense for the whole series.
      if (draft.rrule !== seriesRule) return save("all");
      return setAskScope({ kind: "save" });
    }
    setAskScope(null);
    setBusy(true);
    setError(null);
    const body = {
      calendarId: draft.calendarId,
      title: draft.title.trim(),
      allDay: draft.allDay,
      start: draft.allDay ? toDateString(draft.start) : draft.start.toISOString(),
      end: draft.allDay ? toDateString(draft.end) : draft.end.toISOString(),
      location: draft.location || null,
      description: draft.description || null,
      transparency: draft.free ? "transparent" : "opaque",
      timeZone: localTimeZone(),
      // Editing one occurrence never changes the series' rule.
      rrule: draft.seriesId && scope === "this" ? null : draft.rrule,
    };
    const res = await fetch(draft.id ? `/api/events/${draft.id}?scope=${scope}` : "/api/events", {
      method: draft.id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? "Save failed");
    onSaved();
  };

  const remove = async (scope?: "this" | "all") => {
    if (!event) return;
    if (isSeries && !scope) return setAskScope({ kind: "delete" });
    if (!isSeries && !confirm(`Delete "${event.title}"?`)) return;
    setAskScope(null);
    setBusy(true);
    const res = await fetch(`/api/events/${event.id}?scope=${scope ?? "this"}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? "Delete failed");
    onSaved();
  };

  const saveNotes = async () => {
    if (!event || notes === (event.notes ?? "")) return;
    await supabaseBrowser().from("events").update({ notes: notes || null }).eq("id", event.id);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {draft ? (
          <EditForm draft={draft} setDraft={setDraft} calendars={calendars} />
        ) : event ? (
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <span className="mt-1.5 h-3.5 w-3.5 shrink-0 rounded" style={{ background: event.color ?? cal?.color }} />
              <div className="min-w-0 flex-1">
                <h2 className={`text-lg font-semibold ${event.completed_at ? "line-through opacity-60" : ""}`}>{event.title}</h2>
                <p className="text-sm text-muted">{describeWhen(event)}</p>
                {seriesRule && <p className="text-sm text-muted">↻ {describeRRule(seriesRule)}{event.is_exception ? " (this one edited)" : ""}</p>}
                {cal && <p className="text-sm text-muted">{cal.name}</p>}
              </div>
            </div>

            <button
              onClick={() => onToggleComplete(event)}
              disabled={!isAdmin}
              className={`w-full rounded-xl px-4 py-2 text-sm font-medium disabled:cursor-default ${event.completed_at ? "bg-green-600 text-white" : "border border-line hover:bg-line disabled:hover:bg-transparent"}`}
            >
              {event.completed_at
                ? `✓ Completed ${new Date(event.completed_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
                : isAdmin ? "Mark complete" : "Not completed"}
            </button>

            {event.location && <Row icon="📍">{event.location}</Row>}
            {event.conference_url && (
              <Row icon="🔗">
                <a className="break-all text-accent underline" href={event.conference_url} target="_blank" rel="noreferrer">{event.conference_url}</a>
              </Row>
            )}
            {event.description && (
              <Row icon="≡">
                <div className="whitespace-pre-wrap break-words text-sm">{stripHtml(event.description)}</div>
              </Row>
            )}
            {isAdmin ? (
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">Notes (shown on Pi)</label>
                <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={saveNotes} placeholder="Add a note…" />
              </div>
            ) : (
              event.notes && <Row icon="✎"><div className="whitespace-pre-wrap text-sm">{event.notes}</div></Row>
            )}
          </div>
        ) : null}

        {error && <p className="mt-3 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{error}</p>}

        {askScope ? (
          <div className="mt-4 rounded-xl border border-line p-3">
            <p className="mb-2 text-sm font-medium">{askScope.kind === "save" ? "Save changes to" : "Delete"}…</p>
            <div className="flex flex-wrap gap-2">
              <button disabled={busy} className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-line"
                onClick={() => (askScope.kind === "save" ? save("this") : remove("this"))}>This event</button>
              <button disabled={busy} className={`rounded-lg px-3 py-1.5 text-sm text-white ${askScope.kind === "delete" ? "bg-red-600" : "bg-accent"}`}
                onClick={() => (askScope.kind === "save" ? save("all") : remove("all"))}>All events in the series</button>
              <button className="rounded-lg px-3 py-1.5 text-sm hover:bg-line" onClick={() => setAskScope(null)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {draft ? (
              <>
                <button disabled={busy} onClick={() => save()} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                  {busy ? "Saving…" : "Save"}
                </button>
                <button onClick={draft.id ? () => setDraft(null) : onClose} className="rounded-lg px-4 py-2 text-sm hover:bg-line">Cancel</button>
              </>
            ) : event ? (
              <>
                {isAdmin && (
                  <>
                    <button onClick={startEdit} className="rounded-lg border border-line px-4 py-2 text-sm hover:bg-line">Edit</button>
                    <button disabled={busy} onClick={() => remove()} className="rounded-lg px-4 py-2 text-sm text-red-600 hover:bg-red-500/10">Delete</button>
                  </>
                )}
                <button onClick={onClose} className="ml-auto rounded-lg px-4 py-2 text-sm hover:bg-line">Close</button>
              </>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function EditForm({ draft, setDraft, calendars }: { draft: Draft; setDraft: (d: Draft) => void; calendars: Calendar[] }) {
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const lastDay = addDays(draft.end, -1); // all-day end is exclusive internally
  return (
    <div className="space-y-3">
      <input autoFocus className="!text-lg font-medium" placeholder="Add title" value={draft.title} onChange={(e) => set({ title: e.target.value })} />
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="!w-4 h-4 !p-0"
            checked={draft.allDay}
            onChange={(e) => {
              const allDay = e.target.checked;
              const s = new Date(draft.start.getFullYear(), draft.start.getMonth(), draft.start.getDate());
              set(allDay
                ? { allDay, start: s, end: addDays(s, 1) }
                : { allDay, start: new Date(s.getTime() + 9 * 3600_000), end: new Date(s.getTime() + 10 * 3600_000) });
            }}
          />
          All day
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="!w-4 h-4 !p-0" checked={Boolean(draft.free)} onChange={(e) => set({ free: e.target.checked })} />
          Show as free
        </label>
      </div>
      {draft.allDay ? (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Start">
            <input type="date" value={toDateString(draft.start)} onChange={(e) => {
              if (!e.target.value) return;
              const start = parseDate(e.target.value);
              set({ start, end: draft.end <= start ? addDays(start, 1) : draft.end });
            }} />
          </Field>
          <Field label="End">
            <input type="date" value={toDateString(lastDay)} onChange={(e) => e.target.value && set({ end: addDays(parseDate(e.target.value), 1) })} />
          </Field>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label="Start">
            <input type="datetime-local" value={toLocalInput(draft.start)} onChange={(e) => {
              if (!e.target.value) return;
              const start = new Date(e.target.value);
              const dur = draft.end.getTime() - draft.start.getTime();
              set({ start, end: new Date(start.getTime() + Math.max(dur, 15 * 60_000)) });
            }} />
          </Field>
          <Field label="End">
            <input type="datetime-local" value={toLocalInput(draft.end)} onChange={(e) => e.target.value && set({ end: new Date(e.target.value) })} />
          </Field>
        </div>
      )}
      <Field label="Repeat">
        <RecurrencePicker value={draft.rrule} start={draft.start} onChange={(rrule) => set({ rrule })} />
      </Field>
      <Field label="Calendar">
        <select value={draft.calendarId} onChange={(e) => set({ calendarId: e.target.value })}>
          {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <Field label="Location">
        <input value={draft.location} onChange={(e) => set({ location: e.target.value })} placeholder="Add location" />
      </Field>
      <Field label="Description">
        <textarea rows={3} value={draft.description} onChange={(e) => set({ description: e.target.value })} />
      </Field>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

function Row({ icon, children }: { icon: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 text-sm">
      <span className="w-4 shrink-0 text-center text-muted">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function describeWhen(e: CalEvent) {
  const { start, end } = eventBounds(e);
  const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  if (e.all_day) {
    const last = addDays(end, -1);
    return last.getTime() === start.getTime() ? day(start) : `${day(start)} – ${day(last)}`;
  }
  if (start.toDateString() === end.toDateString()) return `${day(start)} · ${fmtTime(start)} – ${fmtTime(end)}`;
  return `${day(start)} ${fmtTime(start)} – ${day(end)} ${fmtTime(end)}`;
}

function stripHtml(s: string) {
  return s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}
