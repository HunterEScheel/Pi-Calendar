// .ics import (admins only). multipart/form-data: file, timeZone, and calendarId or newCalendarName.
import { caller, HttpError, json, serve } from "../_shared/http.ts";
import { importIcs } from "../_shared/import-ics.ts";

const MAX_BYTES = 10 * 1024 * 1024;

serve(async (req) => {
  const c = await caller(req);
  if (!c.canWrite) throw new HttpError(403, "Only admins can import");
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "Choose an .ics file");
  if (file.size > MAX_BYTES) throw new HttpError(413, "File is larger than 10 MB");
  const text = await file.text();
  if (!text.includes("BEGIN:VCALENDAR")) throw new HttpError(400, "That isn't an .ics calendar file");
  const result = await importIcs(c.db, c.userId, text, {
    calendarId: (form.get("calendarId") as string) || undefined,
    newCalendarName: (form.get("newCalendarName") as string) || undefined,
    fileName: file.name,
    timeZone: (form.get("timeZone") as string) || "UTC",
  });
  return json(result);
});
