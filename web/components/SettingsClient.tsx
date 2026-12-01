"use client";
import { useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";
import { calendarName, type Calendar, type Device } from "@/lib/types";
import { localTimeZone } from "@/lib/time";

export default function SettingsClient({
  initialCalendars,
  initialDevices,
}: {
  initialCalendars: Calendar[];
  initialDevices: Device[];
}) {
  const supabase = supabaseBrowser();
  const [calendars, setCalendars] = useState(initialCalendars);
  const [devices, setDevices] = useState(initialDevices);
  const [code, setCode] = useState("");
  const [pairMsg, setPairMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const updateCal = async (id: string, patch: Partial<Calendar>) => {
    setCalendars((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    await supabase.from("calendars").update(patch).eq("id", id);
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
      .select("id, name, timezone, days, day_start_hour, day_end_hour, last_seen_at, created_at").order("created_at");
    if (data) setDevices(data as Device[]);
  };

  const pair = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairMsg(null);
    const res = await fetch("/api/devices/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, timezone: localTimeZone() }),
    });
    const j = await res.json();
    setPairMsg(res.ok ? { ok: true, text: `Paired "${j.name}". It will update in a few seconds.` } : { ok: false, text: j.error });
    if (res.ok) {
      setCode("");
      refreshDevices();
    }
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
        <Link href="/" className="rounded-lg px-2 py-1 hover:bg-line">← Back</Link>
        <h1 className="text-xl font-semibold">Calendars &amp; devices</h1>
      </div>

      <section className="rounded-2xl border border-line bg-panel p-4">
        <h2 className="font-semibold">Calendars</h2>
        <p className="mb-3 text-sm text-muted">
          Choose which calendars appear on the web app and on your Pi displays. Order controls the Pi&apos;s column order.
        </p>
        <div className="divide-y divide-line">
          {calendars.map((c, i) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="flex flex-col">
                <button className="text-xs text-muted hover:text-fg disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">▲</button>
                <button className="text-xs text-muted hover:text-fg disabled:opacity-30" disabled={i === calendars.length - 1} onClick={() => move(i, 1)} aria-label="Move down">▼</button>
              </div>
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: c.color }} />
              <input
                className="!w-auto min-w-0 flex-1 !border-transparent !bg-transparent hover:!border-line focus:!border-line"
                defaultValue={calendarName(c)}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  const display_name = !v || v === c.summary ? null : v;
                  if (display_name !== c.display_name) updateCal(c.id, { display_name });
                }}
                title={c.summary}
              />
              <span className="text-xs text-muted">{c.access_role === "owner" || c.access_role === "writer" ? "" : "read-only"}</span>
              <Toggle label="Web" on={c.show_on_web} onChange={(v) => updateCal(c.id, { show_on_web: v })} />
              <Toggle label="Pi" on={c.show_on_pi} onChange={(v) => updateCal(c.id, { show_on_pi: v })} />
              <Toggle label="Sync" on={c.sync_enabled} onChange={(v) => updateCal(c.id, { sync_enabled: v })} />
            </div>
          ))}
          {calendars.length === 0 && <p className="py-3 text-sm text-muted">No calendars yet. Use “Sync now” on the main page.</p>}
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-panel p-4">
        <h2 className="font-semibold">Pi displays</h2>
        <p className="mb-3 text-sm text-muted">Power on the Pi. When it shows a 6-character code, enter it here.</p>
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
