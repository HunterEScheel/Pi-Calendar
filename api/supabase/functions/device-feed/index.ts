// Read-only feed for a paired Pi. Auth: header `x-device-secret: <raw secret>`.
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
    .select("id, summary, display_name, color, sort_order, is_primary")
    .eq("user_id", device.user_id)
    .eq("show_on_pi", true)
    .order("sort_order").order("summary");
  if (calErr) return json({ error: calErr.message }, 500);

  const from = new Date(Date.now() - 86400_000);
  const to = new Date(Date.now() + (device.days + 2) * 86400_000);
  const calIds = (calendars ?? []).map((c) => c.id);

  let events: unknown[] = [];
  if (calIds.length) {
    const { data, error } = await db.from("events")
      .select("id, calendar_id, title, location, description, all_day, start_at, end_at, start_date, end_date, color, completed_at, notes, conference_url, transparency")
      .eq("user_id", device.user_id)
      .in("calendar_id", calIds)
      .lt("start_at", to.toISOString())
      .gt("end_at", from.toISOString())
      .order("start_at");
    if (error) return json({ error: error.message }, 500);
    events = data ?? [];
  }

  const { pair_code: _p, pair_expires_at: _e, user_id: _u, ...settings } = device;
  return json({
    paired: true,
    server_time: new Date().toISOString(),
    device: settings,
    calendars: calendars ?? [],
    events,
  });
});
