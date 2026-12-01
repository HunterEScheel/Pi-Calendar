import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/supabase/server";
import { createEvent } from "@/lib/events-server";
import { errorResponse, eventInputSchema, unauthorized } from "@/lib/api";

export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();
  try {
    const input = eventInputSchema.parse(await req.json());
    const id = await createEvent(session.db, session.user.id, input);
    return NextResponse.json({ id });
  } catch (e) {
    return errorResponse(e);
  }
}
