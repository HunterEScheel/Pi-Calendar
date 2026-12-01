import "server-only";
import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import { z } from "zod";
import { supabaseAdmin } from "./supabase/server";
import { createEvent } from "./google";

// Calendar assistant (OpenAI function calling): answers "am I busy...?" and
// adds events to a chosen calendar. Every tool is scoped to the signed-in user.

let client: OpenAI | undefined; // created lazily; reads OPENAI_API_KEY
const MODEL = process.env.OPENAI_MODEL || "gpt-5";
const MAX_STEPS = 8;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

const SYSTEM = `You are the scheduling assistant inside Pi Calendar, a Google Calendar companion app.

You can look up the user's calendars and events, check whether they are busy, create events, and mark events complete.

Guidelines:
- Resolve relative dates ("tomorrow", "Friday at 3") against the current local time and time zone given below. Pass times to tools as ISO 8601 with the user's UTC offset.
- To answer "am I busy/free", call check_availability for the exact window. Events that show as "free" don't count as busy. Name the conflicting events.
- Before creating an event, make sure you know which calendar it goes on. If the user named one, match it to list_calendars (case-insensitive, partial names are fine). If they did not and it is ambiguous, use their primary calendar and say so. Only writable calendars can take new events.
- If no duration is given, use 1 hour for meetings/appointments, 30 minutes for calls.
- After creating an event, confirm title, calendar, and local date/time in one short sentence. Mention any overlap with existing events.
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

function makeTools(userId: string, tz: string, onChange: () => void) {
  const db = supabaseAdmin();

  const calendarsById = async () => {
    const { data } = await db.from("calendars")
      .select("id, summary, display_name, access_role, is_primary")
      .eq("user_id", userId).order("sort_order");
    return new Map((data ?? []).map((c) => [c.id, c]));
  };

  const eventsBetween = async (start: string, end: string) => {
    const cals = await calendarsById();
    const { data, error } = await db.from("events")
      .select("id, calendar_id, title, location, all_day, start_at, end_at, start_date, transparency, completed_at")
      .eq("user_id", userId)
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
        calendar: cal ? cal.display_name || cal.summary : "unknown",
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

  return [
    tool({
      name: "list_calendars",
      description: "List the user's calendars with ids, names, whether they are writable, and which is primary.",
      schema: z.object({}),
      run: async () =>
        [...(await calendarsById()).values()].map((c) => ({
          id: c.id,
          name: c.display_name || c.summary,
          writable: c.access_role === "owner" || c.access_role === "writer",
          primary: c.is_primary,
        })),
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
      description: "Check whether the user is busy during a window. Returns busy=true plus the conflicting events if any busy event overlaps.",
      schema: z.object({ start: iso, end: iso }),
      run: async ({ start, end }) => {
        const events = await eventsBetween(start, end);
        const conflicts = events.filter((e) => e.shows_as === "busy");
        return { busy: conflicts.length > 0, conflicts, free_events_in_window: events.length - conflicts.length };
      },
    }),
    tool({
      name: "create_event",
      description: "Create an event on a specific writable calendar. Use list_calendars first to get the calendar id.",
      schema: z.object({
        calendar_id: z.string().describe("Calendar id from list_calendars"),
        title: z.string(),
        all_day: z.boolean().optional().describe("Defaults to false"),
        start: z.string().describe("Timed: ISO 8601 with offset. All-day: YYYY-MM-DD"),
        end: z.string().describe("Timed: ISO 8601 with offset. All-day: YYYY-MM-DD, exclusive (day after the last day)"),
        location: z.string().optional(),
        description: z.string().optional(),
      }),
      run: async (input) => {
        const id = await createEvent(userId, input.calendar_id, {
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
          .eq("id", event_id).eq("user_id", userId);
        if (error || !count) throw new Error(error?.message ?? "event not found");
        onChange();
        return { ok: true };
      },
    }),
  ];
}

export async function runAssistant(userId: string, timeZone: string, history: ChatTurn[]) {
  let changed = false;
  const tools = makeTools(userId, timeZone, () => { changed = true; });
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
    { role: "system", content: `Current local time: ${now}. Time zone: ${timeZone}.` },
    ...history.map((t) => ({ role: t.role, content: t.content }) as ChatCompletionMessageParam),
  ];

  for (let step = 0; step < MAX_STEPS; step++) {
    client ??= new OpenAI();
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
