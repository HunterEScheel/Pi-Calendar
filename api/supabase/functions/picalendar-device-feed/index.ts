// Read-only feed for a paired Pi (the calendar is shared, so it shows every
// calendar marked "show on Pi"). Auth: header `x-device-secret: <raw secret>`.
// Returns device settings, the calendars marked "show on Pi", and events (UTC)
// covering yesterday .. today + days + 1, so the device can cut its local-time
// window itself whatever its timezone.

import { adminClient, json, sha256Hex } from "../_shared/admin.ts";

Deno.serve(async (req) => {
  const secret = req.headers.get("x-device-secret");
  if (!secret || secret.length < 32) return json({ error: "unauthorized" }, 401);

  const db = adminClient();
  const { data: device } = await db.from("devices")
    .select("id, user_id, name, channel, timezone, days, day_start_hour, day_end_hour, pair_code, pair_expires_at")
    .eq("secret_hash", await sha256Hex(secret))
    .maybeSingle();
  if (!device) return json({ error: "unknown device" }, 401);

  if (!device.user_id) {
    return json({
      paired: false,
      pair_code: device.pair_code,
      pair_expires_at: device.pair_expires_at,
      channel: device.channel,
    });
  }

  await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("id", device.id);

  const { data: calendars, error: calErr } = await db.from("calendars")
    .select("id, name, color, sort_order, spans_all")
    .eq("show_on_pi", true)
    .order("sort_order").order("name");
  if (calErr) return json({ error: calErr.message }, 500);

  const from = new Date(Date.now() - 86400_000);
  const to = new Date(Date.now() + (device.days + 2) * 86400_000);
  const calIds = (calendars ?? []).map((c) => c.id);

  let events: unknown[] = [];
  if (calIds.length) {
    const { data, error } = await db.from("events")
      .select("id, calendar_id, also_calendar_ids, title, location, description, all_day, start_at, end_at, start_date, end_date, color, completed_at, notes, conference_url, transparency")
      // On a shown calendar, either as its main calendar or as one of its extra calendars.
      .or(`calendar_id.in.(${calIds.join(",")}),also_calendar_ids.ov.{${calIds.join(",")}}`)
      .lt("start_at", to.toISOString())
      .gt("end_at", from.toISOString())
      .order("start_at");
    if (error) return json({ error: error.message }, 500);
    events = data ?? [];
  }

  // Where we are each day: explicit picks in the window, plus the default location.
  const [{ data: days }, { data: def }] = await Promise.all([
    db.from("day_locations")
      .select("day, calendar_id, location:locations(name, color)")
      .gte("day", from.toISOString().slice(0, 10))
      .lte("day", to.toISOString().slice(0, 10))
      .order("day"),
    db.from("locations").select("name, color").eq("is_default", true).maybeSingle(),
  ]);
  type Loc = { name: string; color: string };
  const locations = (days ?? []).map((d) => {
    // PostgREST returns the to-one embed as an object (typed loosely as an array).
    const l = (Array.isArray(d.location) ? d.location[0] : d.location) as Loc | null;
    return { day: d.day as string, calendar_id: (d.calendar_id as string | null) ?? null, name: l?.name ?? null, color: l?.color ?? null };
  });

  const { pair_code: _p, pair_expires_at: _e, user_id: _u, ...settings } = device;
  return json({
    paired: true,
    server_time: new Date().toISOString(),
    device: settings,
    calendars: calendars ?? [],
    events,
    default_location: def ?? null, // { name, color } or null
    locations, // [{ day: "YYYY-MM-DD", calendar_id (null = everyone), name, color }]
  });
});
