// Event writes (admins only). The web app calls this for anything involving
// recurrence; RLS still applies because queries run as the caller.
// POST { action: "create", input } | { action: "update", id, scope, input } | { action: "delete", id, scope }
import { z } from "zod";
import { caller, HttpError, json, serve } from "../_shared/http.ts";
import { createEvent, deleteEvent, updateEvent } from "../_shared/events.ts";

const input = z.object({
  calendarId: z.string().uuid(),
  alsoCalendarIds: z.array(z.string().uuid()).max(50).optional(),
  title: z.string().trim().min(1).max(1024),
  allDay: z.boolean(),
  start: z.string().min(10),
  end: z.string().min(10),
  location: z.string().max(2048).nullish(),
  description: z.string().max(8192).nullish(),
  transparency: z.enum(["opaque", "transparent"]).optional(),
  timeZone: z.string().min(1).max(64),
  rrule: z.string().max(512).regex(/^(RRULE:)?FREQ=/i, "invalid RRULE").nullish(),
});
const scope = z.enum(["this", "all"]).default("this");
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), input }),
  z.object({ action: z.literal("update"), id: z.string().uuid(), scope, input }),
  z.object({ action: z.literal("delete"), id: z.string().uuid(), scope }),
]);

serve(async (req) => {
  const c = await caller(req);
  if (!c.canWrite) throw new HttpError(403, "Only admins can change the calendar");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const b = parsed.data;
  switch (b.action) {
    case "create":
      return json({ id: await createEvent(c.db, c.userId, b.input) });
    case "update":
      return json({ id: await updateEvent(c.db, b.id, b.input, b.scope) });
    case "delete":
      await deleteEvent(c.db, b.id, b.scope);
      return json({ ok: true });
  }
});
