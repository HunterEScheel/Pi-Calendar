"use client";
import { useState } from "react";
import { WEEKDAYS, describeRRule, fromRRule, toRRule, type Freq, type SimpleRecurrence } from "@/lib/recurrence";

const DAY_LABEL = ["S", "M", "T", "W", "T", "F", "S"];

/** Google-style repeat chooser: presets plus a custom editor. `value` is an RRULE body or null. */
export default function RecurrencePicker({
  value,
  start,
  onChange,
}: {
  value: string | null;
  start: Date;
  onChange: (rrule: string | null) => void;
}) {
  const wd = WEEKDAYS[start.getDay()];
  const dayName = start.toLocaleDateString(undefined, { weekday: "long" });
  const presets: { key: string; label: string; rrule: string | null }[] = [
    { key: "none", label: "Does not repeat", rrule: null },
    { key: "daily", label: "Daily", rrule: "FREQ=DAILY" },
    { key: "weekly", label: `Weekly on ${dayName}`, rrule: `FREQ=WEEKLY;BYDAY=${wd}` },
    { key: "weekdays", label: "Every weekday (Mon–Fri)", rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
    { key: "monthly", label: `Monthly on day ${start.getDate()}`, rrule: "FREQ=MONTHLY" },
    { key: "yearly", label: `Yearly on ${start.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`, rrule: "FREQ=YEARLY" },
  ];
  const match = presets.find((p) => p.rrule === value);
  const simple = value ? fromRRule(value) : null;
  const [custom, setCustom] = useState(!match && value !== null);

  const selected = custom ? "custom" : match ? match.key : value ? "keep" : "none";
  const r: SimpleRecurrence = simple ?? { freq: "WEEKLY", interval: 1, byDay: [wd], end: { type: "never" } };
  const update = (patch: Partial<SimpleRecurrence>) => onChange(toRRule({ ...r, ...patch }));

  return (
    <div className="space-y-2">
      <select
        value={selected}
        onChange={(e) => {
          const k = e.target.value;
          if (k === "custom") {
            setCustom(true);
            onChange(toRRule(r));
          } else if (k !== "keep") {
            setCustom(false);
            onChange(presets.find((p) => p.key === k)!.rrule);
          }
        }}
      >
        {presets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        {!match && value && !simple && <option value="keep">{describeRRule(value)} (imported)</option>}
        <option value="custom">Custom…</option>
      </select>

      {custom && (
        <div className="space-y-2 rounded-lg border border-line p-2 text-sm">
          <div className="flex items-center gap-2">
            Every
            <input type="number" min={1} max={99} className="!w-16" value={r.interval}
              onChange={(e) => update({ interval: Math.max(1, +e.target.value || 1) })} />
            <select className="!w-auto" value={r.freq} onChange={(e) => update({ freq: e.target.value as Freq })}>
              <option value="DAILY">day(s)</option>
              <option value="WEEKLY">week(s)</option>
              <option value="MONTHLY">month(s)</option>
              <option value="YEARLY">year(s)</option>
            </select>
          </div>
          {r.freq === "WEEKLY" && (
            <div className="flex gap-1">
              {WEEKDAYS.map((d, i) => {
                const on = r.byDay.includes(d);
                return (
                  <button key={d} type="button"
                    className={`h-8 w-8 rounded-full text-xs ${on ? "bg-accent text-white" : "border border-line"}`}
                    onClick={() => {
                      const next = on ? r.byDay.filter((x) => x !== d) : [...r.byDay, d];
                      update({ byDay: next.length ? WEEKDAYS.filter((x) => next.includes(x)) : [wd] });
                    }}>
                    {DAY_LABEL[i]}
                  </button>
                );
              })}
            </div>
          )}
          <div className="space-y-1">
            <div className="text-xs text-muted">Ends</div>
            <label className="flex items-center gap-2">
              <input type="radio" className="!w-4 !p-0" checked={r.end.type === "never"} onChange={() => update({ end: { type: "never" } })} /> Never
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" className="!w-4 !p-0" checked={r.end.type === "until"}
                onChange={() => {
                  const d = new Date(start.getFullYear(), start.getMonth() + 3, start.getDate());
                  update({ end: { type: "until", date: d.toISOString().slice(0, 10) } });
                }} /> On
              <input type="date" className="!w-auto" disabled={r.end.type !== "until"}
                value={r.end.type === "until" ? r.end.date : ""}
                onChange={(e) => e.target.value && update({ end: { type: "until", date: e.target.value } })} />
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" className="!w-4 !p-0" checked={r.end.type === "count"} onChange={() => update({ end: { type: "count", count: 10 } })} /> After
              <input type="number" min={1} max={999} className="!w-20" disabled={r.end.type !== "count"}
                value={r.end.type === "count" ? r.end.count : 10}
                onChange={(e) => update({ end: { type: "count", count: Math.max(1, +e.target.value || 1) } })} /> times
            </label>
          </div>
          {value && <div className="text-xs text-muted">{describeRRule(value)}</div>}
        </div>
      )}
    </div>
  );
}
