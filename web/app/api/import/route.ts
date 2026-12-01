import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/supabase/server";
import { importIcs } from "@/lib/import-ics";
import { errorResponse, unauthorized, forbidden } from "@/lib/api";

export const maxDuration = 60;
const MAX_BYTES = 4 * 1024 * 1024; // Vercel's request body limit is 4.5 MB

// multipart/form-data: file, timeZone, and either calendarId or newCalendarName.
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();
  if (!session.canWrite) return forbidden();
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose an .ics file" }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "File is larger than 4 MB" }, { status: 413 });
    const text = await file.text();
    if (!text.includes("BEGIN:VCALENDAR")) return NextResponse.json({ error: "That isn't an .ics calendar file" }, { status: 400 });

    const result = await importIcs(session.db, session.user.id, text, {
      calendarId: (form.get("calendarId") as string) || undefined,
      newCalendarName: (form.get("newCalendarName") as string) || undefined,
      fileName: file.name,
      timeZone: (form.get("timeZone") as string) || "UTC",
    });
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
