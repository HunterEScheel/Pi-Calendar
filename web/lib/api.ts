import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { GoogleReauthRequired } from "./google";

export const eventInputSchema = z.object({
  calendarId: z.string().uuid(),
  title: z.string().trim().min(1).max(1024),
  allDay: z.boolean(),
  start: z.string().min(10),
  end: z.string().min(10),
  location: z.string().max(2048).nullish(),
  description: z.string().max(8192).nullish(),
  timeZone: z.string().optional(),
});

export function errorResponse(e: unknown) {
  if (e instanceof z.ZodError) return NextResponse.json({ error: "invalid input", issues: e.issues }, { status: 400 });
  if (e instanceof GoogleReauthRequired) return NextResponse.json({ error: e.message, reauth: true }, { status: 401 });
  const message = e instanceof Error ? e.message : "unknown error";
  console.error(e);
  return NextResponse.json({ error: message }, { status: 500 });
}
