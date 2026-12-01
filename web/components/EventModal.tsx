"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { calendarName, isWritable, type CalEvent, type Calendar } from "@/lib/types";
import { addDays, eventBounds, fmtTime, localTimeZone, parseDate, toDateString, toLocalInput } from "@/lib/time";

export interface Draft {
  id?: string;
  calendarId: string;
  title: string;
  allDay: boolean;
  start: Date;
  end: Date; // exclusive for all-day
  location: string;
  description: string;
}

function draftFromEvent(e: CalEvent): Draft {
  const { start, end } = eventBounds(e);
  return {
    id: e.id,
    calendarId: e.calendar_id,
    title: e.title,
    allDay: e.all_day,
    start,
    end,
    location: e.location ?? "",
    description: e.description ?? "",
  };
}

export default function EventModal({
  event,
  draft: initialDraft,
  calendars,
  onClose,
  onSaved,
  onToggleComplete,
}: {
  event: CalEvent | null;
  draft: Draft | null;
  calendars: Calendar[];
  onClose: () => void;
  onSaved: () => void;
  onToggleComplete: (e: CalEvent) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(initialDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState(event?.notes ?? "");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const cal = event ? calendars.find((c) => c.id === event.calendar_id) : undefined;
  const writableCals = calendars.filter(isWritable);

  const save = async () => {
    if (!draft) return;
    if (!draft.title.trim()) return setError("Add a title");
    if (draft.end <= draft.start) return setError("End must be after start");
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
      timeZone: localTimeZone(),
    };
    const res = await fetch(draft.id ? `/api/events/${draft.id}` : "/api/events", {
      method: draft.id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      if (j.reauth) window.location.href = "/login";
      return setError(j.error ?? "Save failed");
    }
    onSaved();
  };

  const remove = async () => {
    if (!event || !confirm(`Delete "${event.title}"?`)) return;
    setBusy(true);
    const res = await fetch(`/api/events/${event.id}`, { method: "DELETE" });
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
          <EditForm draft={draft} setDraft={setDraft} calendars={writableCals} />
        ) : event ? (
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <span className="mt-1.5 h-3.5 w-3.5 shrink-0 rounded" style={{ background: event.color ?? cal?.color }} />
              <div className="min-w-0 flex-1">
                <h2 className={`text-lg font-semibold ${event.completed_at ? "line-through opacity-60" : ""}`}>{event.title}</h2>
                <p className="text-sm text-muted">{describeWhen(event)}</p>
                {cal && <p className="text-sm text-muted">{calendarName(cal)}</p>}
              </div>
            </div>

            <button
              onClick={() => onToggleComplete(event)}
              className={`w-full rounded-xl px-4 py-2 text-sm font-medium ${event.completed_at ? "bg-green-600 text-white" : "border border-line hover:bg-line"}`}
            >
              {event.completed_at
                ? `✓ Completed ${new Date(event.completed_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
                : "Mark complete"}
            </button>

            {event.location && <Row icon="📍">{event.location}</Row>}
            {event.conference_url && (
              <Row icon="🎥">
                <a className="text-accent underline" href={event.conference_url} target="_blank" rel="noreferrer">Join video call</a>
              </Row>
            )}
            {event.attendees?.length > 0 && (
              <Row icon="👥">
                <ul className="space-y-0.5">
                  {event.attendees.map((a) => (
                    <li key={a.email} className="truncate">
                      {a.name || a.email}
                      {a.response && a.response !== "needsAction" && <span className="text-muted"> · {a.response}</span>}
                    </li>
                  ))}
                </ul>
              </Row>
            )}
            {event.description && (
              <Row icon="≡">
                <div className="whitespace-pre-wrap break-words text-sm">{stripHtml(event.description)}</div>
              </Row>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
                Private notes (shown on Pi)
              </label>
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={saveNotes} placeholder="Add a note…" />
            </div>
          </div>
        ) : null}

        {error && <p className="mt-3 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{error}</p>}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {draft ? (
            <>
              <button disabled={busy} onClick={save} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {busy ? "Saving…" : "Save"}
              </button>
              <button onClick={draft.id ? () => setDraft(null) : onClose} className="rounded-lg px-4 py-2 text-sm hover:bg-line">Cancel</button>
            </>
          ) : event ? (
            <>
              {cal && isWritable(cal) && (
                <>
                  <button onClick={() => setDraft(draftFromEvent(event))} className="rounded-lg border border-line px-4 py-2 text-sm hover:bg-line">Edit</button>
                  <button disabled={busy} onClick={remove} className="rounded-lg px-4 py-2 text-sm text-red-600 hover:bg-red-500/10">Delete</button>
                </>
              )}
              {event.html_link && (
                <a href={event.html_link} target="_blank" rel="noreferrer" className="ml-auto text-sm text-accent hover:underline">
                  Open in Google
                </a>
              )}
              <button onClick={onClose} className={`${event.html_link ? "" : "ml-auto"} rounded-lg px-4 py-2 text-sm hover:bg-line`}>Close</button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function EditForm({
  draft,
  setDraft,
  calendars,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  calendars: Calendar[];
}) {
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  // All-day end is exclusive internally; show the inclusive last day.
  const lastDay = addDays(draft.end, -1);
  return (
    <div className="space-y-3">
      <input autoFocus className="!text-lg font-medium" placeholder="Add title" value={draft.title} onChange={(e) => set({ title: e.target.value })} />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="!w-4 h-4 !p-0"
          checked={draft.allDay}
          onChange={(e) => {
            const allDay = e.target.checked;
            const s = new Date(draft.start.getFullYear(), draft.start.getMonth(), draft.start.getDate());
            set(
              allDay
                ? { allDay, start: s, end: addDays(s, 1) }
                : { allDay, start: new Date(s.getTime() + 9 * 3600_000), end: new Date(s.getTime() + 10 * 3600_000) },
            );
          }}
        />
        All day
      </label>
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
      <Field label="Calendar">
        <select value={draft.calendarId} onChange={(e) => set({ calendarId: e.target.value })}>
          {calendars.map((c) => (
            <option key={c.id} value={c.id}>{calendarName(c)}</option>
          ))}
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
