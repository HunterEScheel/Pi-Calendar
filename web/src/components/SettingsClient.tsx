import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, callFunction } from "@/lib/supabase";
import { CALENDAR_COLUMNS, LOCATION_COLUMNS, PALETTE, mapsUrl, type Calendar, type Device, type Location } from "@/lib/types";
import { localTimeZone } from "@/lib/time";
import type { Profile } from "@/lib/auth";

export default function SettingsClient({
  userId,
  initialPeople,
  initialCalendars,
  initialDevices,
}: {
  userId: string;
  initialPeople: Profile[];
  initialCalendars: Calendar[];
  initialDevices: Device[];
}) {
  const [calendars, setCalendars] = useState(initialCalendars);
  const [devices, setDevices] = useState(initialDevices);
  const [newCal, setNewCal] = useState("");
  const [code, setCode] = useState("");
  const [pairMsg, setPairMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const reloadCalendars = async () => {
    const { data } = await supabase.from("calendars").select(CALENDAR_COLUMNS).order("sort_order").order("name");
    if (data) setCalendars(data as Calendar[]);
  };

  const updateCal = async (id: string, patch: Partial<Calendar>) => {
    setCalendars((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    const { error } = await supabase.from("calendars").update(patch).eq("id", id);
    if (error) alert(error.message);
  };

  const addCalendar = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCal.trim();
    if (!name) return;
    const { error } = await supabase.from("calendars").insert({
      user_id: userId,
      name,
      color: PALETTE[calendars.length % PALETTE.length],
      sort_order: calendars.length,
    });
    if (error) return alert(error.message);
    setNewCal("");
    reloadCalendars();
  };

  const deleteCalendar = async (c: Calendar) => {
    if (!confirm(`Delete "${c.name}" and all of its events? This can't be undone.`)) return;
    const { error } = await supabase.from("calendars").delete().eq("id", c.id);
    if (error) return alert(error.message);
    setCalendars((cs) => cs.filter((x) => x.id !== c.id));
  };

  const move = async (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= calendars.length) return;
    const next = [...calendars];
    [next[idx], next[j]] = [next[j], next[idx]];
    const withOrder = next.map((c, i) => ({ ...c, sort_order: i }));
    setCalendars(withOrder);
    await Promise.all(
      withOrder
        .filter((c, i) => calendars[i]?.id !== c.id)
        .map((c) => supabase.from("calendars").update({ sort_order: c.sort_order }).eq("id", c.id)),
    );
  };

  const refreshDevices = async () => {
    const { data } = await supabase.from("devices")
      .select("id, name, timezone, days, day_start_hour, day_end_hour, last_seen_at, created_at")
      .order("created_at");
    if (data) setDevices(data as Device[]);
  };

  const pair = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairMsg(null);
    const { data, error } = await supabase.rpc("claim_device", { code, tz: localTimeZone() });
    if (error) return setPairMsg({ ok: false, text: error.message });
    setPairMsg({ ok: true, text: `Paired "${(data as { name: string }).name}". It will update in a few seconds.` });
    setCode("");
    refreshDevices();
  };

  const updateDevice = async (id: string, patch: Partial<Device>) => {
    setDevices((ds) => ds.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    const { error } = await supabase.from("devices").update(patch).eq("id", id);
    if (error) alert(error.message);
  };

  const removeDevice = async (d: Device) => {
    if (!confirm(`Unpair "${d.name}"? It will show a new pairing code.`)) return;
    await supabase.from("devices").delete().eq("id", d.id);
    setDevices((ds) => ds.filter((x) => x.id !== d.id));
  };

  const timeZones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [localTimeZone()];

  return (
    <div className="mx-auto max-w-3xl space-y-8 p-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="flex items-center gap-3">
        <Link to="/" className="rounded-lg px-2 py-1 hover:bg-line">← Back</Link>
        <h1 className="text-xl font-semibold">Settings</h1>
      </div>

      <section className="rounded-2xl border border-line bg-panel p-4">
        <h2 className="font-semibold">Calendars</h2>
        <p className="mb-3 text-sm text-muted">
          Choose which calendars appear on the web app and on your Pi displays. In the 1 day and 3 day views each calendar
          gets its own column (in this order); calendars marked <b>All columns</b>, like Everyone, stretch across all of them.
        </p>
        <div className="divide-y divide-line">
          {calendars.map((c, i) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="flex flex-col">
                <button className="text-xs text-muted hover:text-fg disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">▲</button>
                <button className="text-xs text-muted hover:text-fg disabled:opacity-30" disabled={i === calendars.length - 1} onClick={() => move(i, 1)} aria-label="Move down">▼</button>
              </div>
              <label className="relative h-5 w-5 shrink-0 cursor-pointer overflow-hidden rounded-full" style={{ background: c.color }} title="Change color">
                <input type="color" className="absolute inset-0 !h-full !w-full cursor-pointer !border-0 !p-0 opacity-0"
                  value={c.color} onChange={(e) => updateCal(c.id, { color: e.target.value })} />
              </label>
              <input
                className="!w-auto min-w-0 flex-1 !border-transparent !bg-transparent hover:!border-line focus:!border-line"
                defaultValue={c.name}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== c.name) updateCal(c.id, { name: v });
                }}
              />
              {c.source === "ics" && <span className="text-xs text-muted">imported</span>}
              <Toggle label="Web" on={c.show_on_web} onChange={(v) => updateCal(c.id, { show_on_web: v })} />
              <Toggle label="Pi" on={c.show_on_pi} onChange={(v) => updateCal(c.id, { show_on_pi: v })} />
              <Toggle label="All columns" on={c.spans_all} onChange={(v) => updateCal(c.id, { spans_all: v })} />
              <button onClick={() => deleteCalendar(c)} className="text-xs text-red-600 hover:underline">Delete</button>
            </div>
          ))}
        </div>
        <form onSubmit={addCalendar} className="mt-3 flex gap-2">
          <input value={newCal} onChange={(e) => setNewCal(e.target.value)} placeholder="New calendar name" maxLength={200} />
          <button className="shrink-0 rounded-lg bg-accent px-4 text-sm font-medium text-white disabled:opacity-50" disabled={!newCal.trim()}>Add</button>
        </form>
      </section>

      <LocationsSection />

      <PeopleSection initial={initialPeople} me={userId} />

      <ImportSection calendars={calendars} onImported={reloadCalendars} />

      <section className="rounded-2xl border border-line bg-panel p-4">
        <h2 className="font-semibold">Pi displays</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-accent/10 p-3 text-sm">
          <span>New Pi? Set it up with your Wi-Fi so it works straight out of the box. No keyboard needed.</span>
          <Link to="/settings/pi-setup" className="shrink-0 rounded-lg bg-accent px-3 py-1.5 font-medium text-white">Prepare an SD card</Link>
        </div>
        <p className="mb-3 text-sm text-muted">Already running Pi Calendar and showing a 6-character code? Enter it here.</p>
        <form onSubmit={pair} className="flex gap-2">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABC123"
            maxLength={6}
            className="!w-40 font-mono tracking-widest uppercase"
          />
          <button className="rounded-lg bg-accent px-4 text-sm font-medium text-white disabled:opacity-50" disabled={code.length !== 6}>Pair</button>
        </form>
        {pairMsg && <p className={`mt-2 text-sm ${pairMsg.ok ? "text-green-600" : "text-red-600"}`}>{pairMsg.text}</p>}

        <div className="mt-4 space-y-3">
          {devices.map((d) => (
            <div key={d.id} className="rounded-xl border border-line p-3">
              <div className="flex items-center gap-2">
                <input className="!w-auto flex-1 font-medium" defaultValue={d.name} onBlur={(e) => e.target.value.trim() && e.target.value !== d.name && updateDevice(d.id, { name: e.target.value.trim() })} />
                <span className={`text-xs ${online(d) ? "text-green-600" : "text-muted"}`}>
                  {online(d) ? "● online" : d.last_seen_at ? `last seen ${new Date(d.last_seen_at).toLocaleString()}` : "never connected"}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="col-span-2 text-xs text-muted">
                  Time zone
                  <select value={d.timezone} onChange={(e) => updateDevice(d.id, { timezone: e.target.value })}>
                    {!timeZones.includes(d.timezone) && <option>{d.timezone}</option>}
                    {timeZones.map((tz) => <option key={tz}>{tz}</option>)}
                  </select>
                </label>
                <label className="text-xs text-muted">
                  Day starts
                  <select value={d.day_start_hour} onChange={(e) => updateDevice(d.id, { day_start_hour: Number(e.target.value) })}>
                    {Array.from({ length: 24 }, (_, h) => h).filter((h) => h < d.day_end_hour).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                  </select>
                </label>
                <label className="text-xs text-muted">
                  Day ends
                  <select value={d.day_end_hour} onChange={(e) => updateDevice(d.id, { day_end_hour: Number(e.target.value) })}>
                    {Array.from({ length: 24 }, (_, h) => h + 1).filter((h) => h > d.day_start_hour).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                  </select>
                </label>
              </div>
              <button onClick={() => removeDevice(d)} className="mt-2 text-xs text-red-600 hover:underline">Unpair</button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function LocationsSection() {
  const [list, setList] = useState<Location[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const { data } = await supabase.from("locations").select(LOCATION_COLUMNS).order("sort_order").order("name");
    if (data) setList(data as Location[]);
  };
  useEffect(() => {
    load();
  }, []);

  const fail = (msg: string) => setError(msg.includes("duplicate") ? "That location already exists." : msg);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    setError(null);
    const { error } = await supabase.from("locations").insert({
      name: n,
      color: PALETTE[(list.length + 1) % PALETTE.length],
      is_default: list.length === 0, // the first location becomes the default
      sort_order: list.length,
    });
    if (error) return fail(error.message);
    setName("");
    load();
  };

  const update = async (l: Location, patch: Partial<Location>) => {
    setError(null);
    setList((ls) => ls.map((x) => (x.id === l.id ? { ...x, ...patch } : x)));
    const { error } = await supabase.from("locations").update(patch).eq("id", l.id);
    if (error) {
      fail(error.message);
      load();
    }
  };

  const makeDefault = async (l: Location) => {
    setError(null);
    const { error } = await supabase.rpc("set_default_location", { loc: l.id });
    if (error) return fail(error.message);
    load();
  };

  const remove = async (l: Location) => {
    if (l.is_default) return setError("Pick another default location before deleting this one.");
    if (!confirm(`Delete "${l.name}"? Days set to it go back to the default location.`)) return;
    const { error } = await supabase.from("locations").delete().eq("id", l.id);
    if (error) return fail(error.message);
    setList((ls) => ls.filter((x) => x.id !== l.id));
  };

  return (
    <section className="rounded-2xl border border-line bg-panel p-4">
      <h2 className="font-semibold">Locations</h2>
      <p className="mb-3 text-sm text-muted">
        Places you spend time, with an optional address for a map link. Days you haven&apos;t set use the <b>default</b> (usually Home). Set where you&apos;ll be by
        clicking a day&apos;s location on the calendar.
      </p>
      {error && <p className="mb-2 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{error}</p>}
      <div className="divide-y divide-line">
        {list.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center gap-3 py-2">
            <label className="relative h-5 w-5 shrink-0 cursor-pointer overflow-hidden rounded-full" style={{ background: l.color }} title="Change color">
              <input type="color" className="absolute inset-0 !h-full !w-full cursor-pointer !border-0 !p-0 opacity-0"
                value={l.color} onChange={(e) => update(l, { color: e.target.value })} />
            </label>
            <div className="min-w-0 flex-1">
              <input
                className="!border-transparent !bg-transparent font-medium hover:!border-line focus:!border-line"
                defaultValue={l.name}
                maxLength={120}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== l.name) update(l, { name: v });
                }}
              />
              <div className="flex items-center gap-1">
                <input
                  className="!border-transparent !bg-transparent !py-0.5 text-xs text-muted hover:!border-line focus:!border-line"
                  defaultValue={l.address ?? ""}
                  placeholder="Add address…"
                  maxLength={300}
                  onBlur={(e) => {
                    const v = e.target.value.trim() || null;
                    if (v !== (l.address ?? null)) update(l, { address: v });
                  }}
                />
                {l.address && (
                  <a href={mapsUrl(l.address)} target="_blank" rel="noreferrer" className="shrink-0 text-xs text-accent hover:underline">
                    Map
                  </a>
                )}
              </div>
            </div>
            {l.is_default ? (
              <span className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-white">⌂ Default</span>
            ) : (
              <button onClick={() => makeDefault(l)} className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:bg-line">
                Make default
              </button>
            )}
            {!l.is_default && <button onClick={() => remove(l)} className="text-xs text-red-600 hover:underline">Delete</button>}
          </div>
        ))}
        {list.length === 0 && <p className="py-2 text-sm text-muted">No locations yet. Add Home first; it becomes the default.</p>}
      </div>
      <form onSubmit={add} className="mt-3 flex gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={list.length ? "Add a location (e.g. Lake cabin)" : "Home"} maxLength={120} />
        <button className="shrink-0 rounded-lg bg-accent px-4 text-sm font-medium text-white disabled:opacity-50" disabled={!name.trim()}>Add</button>
      </form>
    </section>
  );
}

function PeopleSection({ initial, me }: { initial: Profile[]; me: string }) {
  const [people, setPeople] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  const update = async (p: Profile, patch: Partial<Pick<Profile, "is_approved" | "is_admin">>) => {
    // Admin implies approved; un-approving also removes admin.
    if (patch.is_admin) patch.is_approved = true;
    if (patch.is_approved === false) patch.is_admin = false;
    if (p.id === me && patch.is_admin === false && !confirm("Remove your own admin access? You won't be able to change anything afterwards.")) return;
    setError(null);
    const { error } = await supabase.from("users").update(patch).eq("id", p.id);
    if (error) return setError(error.message.includes("At least one admin") ? "There must always be at least one admin." : error.message);
    setPeople((ps) => ps.map((x) => (x.id === p.id ? { ...x, ...patch } : x)));
    if (p.id === me && patch.is_admin === false) window.location.href = "/";
  };

  const remove = async (p: Profile) => {
    if (!confirm(`Remove ${p.name ?? p.email}? They can sign in again later but will need approval.`)) return;
    const { error } = await supabase.from("users").delete().eq("id", p.id);
    if (error) return setError(error.message.includes("At least one admin") ? "There must always be at least one admin." : error.message);
    setPeople((ps) => ps.filter((x) => x.id !== p.id));
  };

  const pending = people.filter((p) => !p.is_approved && !p.is_admin);
  return (
    <section className="rounded-2xl border border-line bg-panel p-4">
      <h2 className="font-semibold">People</h2>
      <p className="mb-3 text-sm text-muted">
        Anyone who signs in with Discord shows up here. <b>Approved</b> people can view the calendar; <b>admins</b> can change it.
        {pending.length > 0 && <span className="ml-1 font-medium text-accent">{pending.length} waiting for approval.</span>}
      </p>
      {error && <p className="mb-2 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{error}</p>}
      <div className="divide-y divide-line">
        {people.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">
                {p.name ?? "(no name)"} {p.id === me && <span className="text-xs text-muted">(you)</span>}
              </div>
              <div className="truncate text-xs text-muted">{p.email ?? "no email"}</div>
            </div>
            {!p.is_approved && !p.is_admin && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-600">pending</span>}
            <Toggle label="Approved" on={p.is_approved || p.is_admin} onChange={(v) => update(p, { is_approved: v })} />
            <Toggle label="Admin" on={p.is_admin} onChange={(v) => update(p, { is_admin: v })} />
            {p.id !== me && <button onClick={() => remove(p)} className="text-xs text-red-600 hover:underline">Remove</button>}
          </div>
        ))}
      </div>
    </section>
  );
}

function ImportSection({ calendars, onImported }: { calendars: Calendar[]; onImported: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [target, setTarget] = useState<string>("new");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setMsg(null);
    const form = new FormData();
    form.set("file", file);
    form.set("timeZone", localTimeZone());
    if (target === "new") form.set("newCalendarName", newName.trim());
    else form.set("calendarId", target);
    try {
      const j = await callFunction<{ calendarName: string; events: number; series: number; overrides: number; skipped: number }>(
        "picalendar-import", form);
      const parts = [`${j.events} event${j.events === 1 ? "" : "s"}`, `${j.series} repeating`];
      if (j.overrides) parts.push(`${j.overrides} edited occurrence${j.overrides === 1 ? "" : "s"}`);
      if (j.skipped) parts.push(`${j.skipped} skipped`);
      setMsg({ ok: true, text: `Imported into "${j.calendarName}": ${parts.join(", ")}.` });
      setFile(null);
      setNewName("");
      if (fileRef.current) fileRef.current.value = "";
      onImported();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Import failed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-panel p-4">
      <h2 className="font-semibold">Import .ics</h2>
      <p className="mb-3 text-sm text-muted">
        Export a calendar as .ics from Google, Outlook or Apple Calendar and import it here. Re-importing the same file
        updates events instead of duplicating them.
      </p>
      <form onSubmit={submit} className="space-y-3">
        <input ref={fileRef} type="file" accept=".ics,text/calendar" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs text-muted">
            Into
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="new">A new calendar</option>
              {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          {target === "new" && (
            <label className="text-xs text-muted">
              Name (optional)
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Uses the file's calendar name" maxLength={200} />
            </label>
          )}
        </div>
        <button disabled={!file || busy} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {busy ? "Importing…" : "Import"}
        </button>
        {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</p>}
      </form>
    </section>
  );
}

function online(d: Device) {
  return d.last_seen_at && Date.now() - Date.parse(d.last_seen_at) < 20 * 60_000;
}

function hourLabel(h: number) {
  if (h === 0 || h === 24) return "12 AM";
  if (h === 12) return "12 PM";
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!on)}
      className={`rounded-full px-3 py-1 text-xs font-medium ${on ? "bg-accent text-white" : "border border-line text-muted"}`}
      aria-pressed={on}
    >
      {label}
    </button>
  );
}
