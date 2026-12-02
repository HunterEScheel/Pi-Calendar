import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import { z } from "zod";
import type { Db } from "./db.ts";
import { createEvent } from "./events.ts";
import { describeRRule } from "./rrule-text.ts";

// Calendar assistant (OpenAI function calling): answers "am I busy...?" and
// adds events to a chosen calendar. Every tool is scoped to the signed-in user.

let client: OpenAI | undefined; // created lazily; reads the OPENAI_API_KEY function secret
const MODEL = Deno.env.get("OPENAI_MODEL") || "gpt-5";
const MAX_STEPS = 8;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

const SYSTEM = `You are the scheduling assistant inside Pi Calendar, a self-hosted calendar app.

You can look up the user's calendars and events, check whether they are busy, create events, mark events complete, and track where the household will be each day (they travel often, so this matters).

Guidelines:
- Resolve relative dates ("tomorrow", "Friday at 3") against the current local time and time zone given below. Pass times to tools as ISO 8601 with the user's UTC offset.
- To answer "am I busy/free", call check_availability for the exact window. Events that show as "free" don't count as busy. Name the conflicting events.
- Before creating an event, make sure you know which calendar it goes on. If the user named one, match it to list_calendars (case-insensitive, partial names are fine). If they did not and there is more than one calendar, use the first one listed and say so.
- An event can belong to several calendars (e.g. one per family member). If the user says it's for several people/calendars, pass the first as calendar_id and the rest as also_calendar_ids.
- For repeating events ("every Tuesday", "daily standup"), pass an RFC 5545 RRULE such as FREQ=WEEKLY;BYDAY=TU, with COUNT or UNTIL (UNTIL=YYYYMMDDT235959) if the user gave an end.
- If no duration is given, use 1 hour for meetings/appointments, 30 minutes for calls.
- After creating an event, confirm title, calendar, and local date/time in one short sentence. Mention any overlap with existing events.
- Locations: calendars usually represent people. Each day the household is at one location from a fixed list (default: usually Home), and any person can be somewhere else that day. Use where_are_we for "where are we/is X" questions, and set_location for "we're at X from A to B" (everyone) or "the kids are at Grandma's Saturday" (people). The location must already be in the list; if it isn't, say so and list the options.
- Keep replies short and conversational; this is a chat panel, often on a phone. No markdown headings.`;

function fmtLocal(iso: string, tz: string, allDay: boolean, dateOnly?: string | null) {
  if (allDay && dateOnly) {
    const [y, m, d] = dateOnly.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", {
      weekday: "short", month: "short", day: "numeric", timeZone: "UTC",
    });
  }
  return new Date(iso).toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz,
  });
}

interface ToolDef<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  run: (input: z.infer<S>) => Promise<unknown>;
}
const tool = <S extends z.ZodType>(t: ToolDef<S>) => t;

function makeTools(db: Db, userId: string, tz: string, onChange: () => void) {

  const calendarsById = async () => {
    const { data } = await db.from("calendars")
      .select("id, name")
      .order("sort_order").order("name");
    return new Map((data ?? []).map((c) => [c.id, c]));
  };

  const eventsBetween = async (start: string, end: string) => {
    const cals = await calendarsById();
    const { data, error } = await db.from("events")
      .select("id, calendar_id, also_calendar_ids, series_id, title, location, all_day, start_at, end_at, start_date, transparency, completed_at")
      .lt("start_at", new Date(end).toISOString())
      .gt("end_at", new Date(start).toISOString())
      .order("start_at")
      .limit(200);
    if (error) throw error;
    return (data ?? []).map((e) => {
      const cal = cals.get(e.calendar_id);
      return {
        id: e.id,
        title: e.title,
        calendar: cal ? cal.name : "unknown",
        also_on: (e.also_calendar_ids ?? []).map((id: string) => cals.get(id)?.name).filter(Boolean),
        repeats: Boolean(e.series_id),
        start: fmtLocal(e.start_at, tz, e.all_day, e.start_date),
        end: e.all_day ? undefined : fmtLocal(e.end_at, tz, false),
        all_day: e.all_day,
        shows_as: e.transparency === "transparent" ? "free" : "busy",
        location: e.location ?? undefined,
        completed: Boolean(e.completed_at),
      };
    });
  };

  const iso = z.string().describe("ISO 8601 date-time with UTC offset, e.g. 2026-12-04T15:00:00-06:00");
  const dateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Calendar date YYYY-MM-DD");

  return [
    tool({
      name: "list_calendars",
      description: "List the user's calendars with ids and names.",
      schema: z.object({}),
      run: async () =>
        [...(await calendarsById()).values()].map((c) => ({ id: c.id, name: c.name })),
    }),
    tool({
      name: "search_events",
      description: "List events overlapping a time window, optionally filtered by a text match on the title.",
      schema: z.object({
        start: iso,
        end: iso,
        query: z.string().optional().describe("Case-insensitive substring to match in event titles"),
      }),
      run: async ({ start, end, query }) => {
        const events = await eventsBetween(start, end);
        return query ? events.filter((e) => e.title.toLowerCase().includes(query.toLowerCase())) : events;
      },
    }),
    tool({
      name: "check_availability",
      description: "Check whether someone is busy during a window. Calendars usually represent people; pass `calendar` to check one person (events on an 'All columns' calendar like Everyone count for everybody). Returns busy=true plus the conflicting events.",
      schema: z.object({ start: iso, end: iso, calendar: z.string().optional().describe("Calendar/person name to check; omit for anyone") }),
      run: async ({ start, end, calendar }) => {
        let events = await eventsBetween(start, end);
        if (calendar) {
          const { data: cals } = await db.from("calendars").select("name, spans_all");
          const all = (cals ?? []) as { name: string; spans_all: boolean }[];
          const match = all.find((c) => c.name.toLowerCase() === calendar.toLowerCase()) ??
            all.find((c) => c.name.toLowerCase().includes(calendar.toLowerCase()));
          if (!match) return { error: `Unknown calendar. Options: ${all.map((c) => c.name).join(", ")}` };
          const spanning = new Set(all.filter((c) => c.spans_all).map((c) => c.name));
          events = events.filter((e) => [e.calendar, ...e.also_on].some((n) => n === match.name || spanning.has(n as string)));
        }
        const conflicts = events.filter((e) => e.shows_as === "busy");
        return { busy: conflicts.length > 0, conflicts, free_events_in_window: events.length - conflicts.length };
      },
    }),
    tool({
      name: "create_event",
      description: "Create an event (optionally repeating) on a specific calendar. Use list_calendars first to get the calendar id.",
      schema: z.object({
        calendar_id: z.string().describe("Main calendar id from list_calendars (sets the color)"),
        also_calendar_ids: z.array(z.string()).optional().describe("Other calendar ids this event also belongs to, e.g. everyone involved"),
        title: z.string(),
        all_day: z.boolean().optional().describe("Defaults to false"),
        start: z.string().describe("Timed: ISO 8601 with offset. All-day: YYYY-MM-DD"),
        end: z.string().describe("Timed: ISO 8601 with offset. All-day: YYYY-MM-DD, exclusive (day after the last day)"),
        location: z.string().optional(),
        description: z.string().optional(),
        recurrence: z.string().optional().describe("RRULE for repeating events, e.g. FREQ=WEEKLY;BYDAY=TU;COUNT=10"),
      }),
      run: async (input) => {
        const rrule = input.recurrence?.replace(/^RRULE:/i, "");
        if (rrule) describeRRule(rrule); // throws early on garbage
        const id = await createEvent(db, userId, {
          calendarId: input.calendar_id,
          alsoCalendarIds: input.also_calendar_ids,
          rrule: rrule || null,
          title: input.title,
          allDay: input.all_day ?? false,
          start: input.start,
          end: input.end,
          location: input.location,
          description: input.description,
          timeZone: tz,
        });
        onChange();
        return { ok: true, event_id: id };
      },
    }),
    tool({
      name: "set_event_completed",
      description: "Mark an event complete (or not complete) in Pi Calendar. Use search_events to find the event id.",
      schema: z.object({ event_id: z.string(), completed: z.boolean() }),
      run: async ({ event_id, completed }) => {
        const { error, count } = await db.from("events")
          .update({ completed_at: completed ? new Date().toISOString() : null }, { count: "exact" })
          .eq("id", event_id);
        if (error || !count) throw new Error(error?.message ?? "event not found");
        onChange();
        return { ok: true };
      },
    }),
    tool({
      name: "where_are_we",
      description: "Where the household, and each person (calendar) who is somewhere else, is on each day in a date range (inclusive). A person follows the household unless they have their own pick; days with no pick fall back to the default location.",
      schema: z.object({ start_date: dateArg, end_date: dateArg }),
      run: async ({ start_date, end_date }) => {
        const [locs, days, cals] = await Promise.all([
          db.from("locations").select("id, name, is_default"),
          db.from("day_locations").select("day, calendar_id, location_id").gte("day", start_date).lte("day", end_date),
          db.from("calendars").select("id, name, spans_all"),
        ]);
        const locName = new Map((locs.data ?? []).map((l: { id: string; name: string }) => [l.id, l.name]));
        const calName = new Map((cals.data ?? []).map((c: { id: string; name: string }) => [c.id, c.name]));
        const def = (locs.data ?? []).find((l: { is_default: boolean }) => l.is_default) as { name: string } | undefined;
        const rows = (days.data ?? []) as { day: string; calendar_id: string | null; location_id: string }[];
        const out: { date: string; weekday: string; everyone: string | null; away: boolean; elsewhere?: Record<string, string> }[] = [];
        for (let d = new Date(`${start_date}T12:00:00Z`); d.toISOString().slice(0, 10) <= end_date && out.length < 120; d.setUTCDate(d.getUTCDate() + 1)) {
          const day = d.toISOString().slice(0, 10);
          const hh = rows.find((r) => r.day === day && !r.calendar_id);
          const everyone = (hh ? locName.get(hh.location_id) : def?.name) ?? null;
          const elsewhere: Record<string, string> = {};
          for (const r of rows.filter((r) => r.day === day && r.calendar_id)) {
            const place = locName.get(r.location_id);
            const who = calName.get(r.calendar_id!);
            if (place && who && place !== everyone) elsewhere[who] = place;
          }
          out.push({
            date: day,
            weekday: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
            everyone,
            away: Boolean(everyone && everyone !== def?.name),
            ...(Object.keys(elsewhere).length ? { elsewhere } : {}),
          });
        }
        return { default_location: def?.name ?? null, days: out };
      },
    }),
    tool({
      name: "set_location",
      description: "Set where people will be for every day in a date range (inclusive). Omit `people` for the whole household; pass calendar names to set it for just those people. For people, location 'same as everyone' removes their own pick so they follow the household again. Use the default location's name for home.",
      schema: z.object({
        start_date: dateArg,
        end_date: dateArg,
        location: z.string().describe("Location name from the list (case-insensitive), or 'same as everyone' (people only)"),
        people: z.array(z.string()).optional().describe("Calendar/person names; omit for everyone"),
      }),
      run: async ({ start_date, end_date, location, people }) => {
        if (end_date < start_date) throw new Error("end_date is before start_date");
        const [{ data: locs }, { data: cals }] = await Promise.all([
          db.from("locations").select("id, name, is_default"),
          db.from("calendars").select("id, name, spans_all"),
        ]);
        const all = (locs ?? []) as { id: string; name: string; is_default: boolean }[];
        const calendars = ((cals ?? []) as { id: string; name: string; spans_all: boolean }[]).filter((c) => !c.spans_all);
        const find = <T extends { name: string }>(list: T[], q: string) =>
          list.find((x) => x.name.toLowerCase() === q.toLowerCase()) ?? list.find((x) => x.name.toLowerCase().includes(q.toLowerCase()));

        const who: (string | null)[] = [];
        for (const p of people ?? []) {
          const c = find(calendars, p);
          if (!c) return { ok: false, error: `Unknown person/calendar "${p}". Options: ${calendars.map((c) => c.name).join(", ")}` };
          who.push(c.id);
        }
        if (!who.length) who.push(null);

        const follow = /same as everyone|household|everyone/i.test(location) && who[0] !== null;
        const match = follow ? null : find(all, location);
        if (!follow && !match) return { ok: false, error: `Unknown location. Options: ${all.map((l) => l.name).join(", ") || "(none yet)"}` };

        const days: string[] = [];
        for (let d = new Date(`${start_date}T12:00:00Z`); d.toISOString().slice(0, 10) <= end_date; d.setUTCDate(d.getUTCDate() + 1)) {
          days.push(d.toISOString().slice(0, 10));
          if (days.length > 366) throw new Error("Range too long");
        }
        for (const calendarId of who) {
          const clear = calendarId === null ? match!.is_default : follow;
          if (clear) {
            let q = db.from("day_locations").delete().gte("day", start_date).lte("day", end_date);
            q = calendarId === null ? q.is("calendar_id", null) : q.eq("calendar_id", calendarId);
            const { error } = await q;
            if (error) throw new Error(error.message);
          } else {
            const { error } = await db.from("day_locations")
              .upsert(days.map((day) => ({ day, calendar_id: calendarId, location_id: match!.id })), { onConflict: "day,calendar_id" });
            if (error) throw new Error(error.message);
          }
        }
        onChange();
        return { ok: true, location: follow ? "same as everyone" : match!.name, people: people ?? "everyone", start_date, end_date };
      },
    }),
  ];
}

export async function runAssistant(db: Db, userId: string, canWrite: boolean, timeZone: string, history: ChatTurn[]) {
  let changed = false;
  const WRITE_TOOLS = new Set(["create_event", "set_event_completed", "set_location"]);
  // Approved (read-only) users get the lookup tools only.
  const tools = makeTools(db, userId, timeZone, () => { changed = true; })
    .filter((t) => canWrite || !WRITE_TOOLS.has(t.name));
  const byName = new Map(tools.map((t) => [t.name, t]));
  const openaiTools: ChatCompletionTool[] = tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: z.toJSONSchema(t.schema) as Record<string, unknown>,
    },
  }));

  const now = new Date().toLocaleString("en-US", { dateStyle: "full", timeStyle: "short", timeZone });
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM },
    { role: "system", content: `Current local time: ${now}. Time zone: ${timeZone}.` +
      (canWrite ? "" : " This user has read-only access: you can answer questions but cannot create or change events; say so if asked.") },
    ...history.map((t) => ({ role: t.role, content: t.content }) as ChatCompletionMessageParam),
  ];

  for (let step = 0; step < MAX_STEPS; step++) {
    client ??= new OpenAI({ apiKey: Deno.env.get("OPENAI_API_KEY") });
    const res = await client.chat.completions.create({ model: MODEL, messages, tools: openaiTools });
    const msg = res.choices[0]?.message;
    if (!msg) break;
    if (msg.refusal) return { reply: msg.refusal, changed };

    const calls = (msg.tool_calls ?? []).filter((c) => c.type === "function");
    if (!calls.length) return { reply: msg.content?.trim() || "Done.", changed };

    messages.push(msg);
    const results = await Promise.all(
      calls.map(async (call) => {
        let output: unknown;
        try {
          const t = byName.get(call.function.name);
          if (!t) throw new Error(`unknown tool ${call.function.name}`);
          const parsed = t.schema.safeParse(JSON.parse(call.function.arguments || "{}"));
          if (!parsed.success) throw new Error(`invalid arguments: ${parsed.error.message}`);
          output = await t.run(parsed.data as never);
        } catch (e) {
          output = { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
        return { role: "tool" as const, tool_call_id: call.id, content: JSON.stringify(output) };
      }),
    );
    messages.push(...results);
  }
  return { reply: "Sorry, that took too many steps. Try asking more specifically.", changed };
}
