import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";

export const eventInputSchema = z.object({
  calendarId: z.string().uuid(),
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

export const scopeSchema = z.enum(["this", "all"]).default("this");

export const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });
export const forbidden = (what = "Only admins can change the calendar") => NextResponse.json({ error: what }, { status: 403 });

export function errorResponse(e: unknown) {
  if (e instanceof z.ZodError) return NextResponse.json({ error: "invalid input", issues: e.issues }, { status: 400 });
  const message = e instanceof Error ? e.message : "unknown error";
  console.error(e);
  return NextResponse.json({ error: message }, { status: 500 });
}
