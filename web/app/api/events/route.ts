import { NextResponse, type NextRequest } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { createEvent } from "@/lib/google";
import { errorResponse, eventInputSchema } from "@/lib/api";

export async function POST(req: NextRequest) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const { calendarId, ...input } = eventInputSchema.parse(await req.json());
    const id = await createEvent(user.id, calendarId, input);
    return NextResponse.json({ id });
  } catch (e) {
    return errorResponse(e);
  }
}
