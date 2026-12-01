// Polls Google Calendar for every connected user and mirrors changes into Supabase.
// Invoked every 10 minutes by pg_cron (see migrations/*_sync_cron.sql) and on demand
// by the web app ("Sync now", after sign-in). Body: { user_id?: string }.
//
// Writes only happen for real changes (etag comparison), and table triggers turn
// each write into Realtime pings for that user's Pi devices; web clients get
// postgres_changes directly. So "no change at Google" means "no socket traffic".

import { adminClient, json, safeEqual } from "../_shared/admin.ts";
import {
  getAccessToken,
  GoogleAuthError,
  listCalendars,
  listEvents,
  mapEvent,
  SyncTokenExpired,
  type GoogleAccountRow,
} from "../_shared/google.ts";

const FULL_SYNC_PAST_DAYS = 30;
const FULL_SYNC_FUTURE_DAYS = 365;
const FULL_RESYNC_EVERY_MS = 7 * 24 * 3600 * 1000; // slide the window weekly

type Admin = ReturnType<typeof adminClient>;

interface Stats {
  calendars: number;
  upserted: number;
  deleted: number;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("SYNC_SECRET");
  const auth = req.headers.get("Authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return json({ error: "unauthorized" }, 401);

  let userId: string | undefined;
  try {
    userId = (await req.json())?.user_id;
  } catch { /* empty body */ }

  const db = adminClient();
  let q = db.from("google_accounts").select("user_id, refresh_token, access_token, access_token_expires_at")
    .eq("needs_reauth", false);
  if (userId) q = q.eq("user_id", userId);
  const { data: accounts, error } = await q;
  if (error) return json({ error: error.message }, 500);

  const results: Record<string, Stats | { error: string }> = {};
  for (const acct of accounts ?? []) {
    try {
      results[acct.user_id] = await syncUser(db, acct as GoogleAccountRow);
      await db.from("google_accounts")
        .update({ last_sync_at: new Date().toISOString(), last_sync_error: null })
        .eq("user_id", acct.user_id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results[acct.user_id] = { error: msg };
      await db.from("google_accounts")
        .update({ last_sync_error: msg, needs_reauth: e instanceof GoogleAuthError })
        .eq("user_id", acct.user_id);
      console.error(`sync failed for ${acct.user_id}:`, msg);
    }
  }
  return json({ synced: Object.keys(results).length, results });
});

async function syncUser(db: Admin, acct: GoogleAccountRow): Promise<Stats> {
  const tok = await getAccessToken(acct);
  if (tok.refreshed) {
    await db.from("google_accounts")
      .update({ access_token: tok.token, access_token_expires_at: tok.expiresAt.toISOString() })
      .eq("user_id", acct.user_id);
  }
  const stats: Stats = { calendars: 0, upserted: 0, deleted: 0 };

  // 1. Calendar list.
  const gcals = await listCalendars(tok.token);
  const { data: existing, error } = await db.from("calendars")
    .select("id, google_calendar_id, summary, color, time_zone, access_role, is_primary, description, sync_enabled, sync_token, last_full_sync_at")
    .eq("user_id", acct.user_id);
  if (error) throw error;
  const byGid = new Map(existing!.map((c) => [c.google_calendar_id, c]));

  const toUpsert: Record<string, unknown>[] = [];
  gcals.forEach((g, i) => {
    const cur = byGid.get(g.id);
    const row = {
      user_id: acct.user_id,
      google_calendar_id: g.id,
      summary: g.summaryOverride || g.summary,
      description: g.description ?? null,
      color: g.backgroundColor ?? "#4285f4",
      time_zone: g.timeZone ?? null,
      access_role: g.accessRole,
      is_primary: g.primary ?? false,
    };
    const changed = !cur || cur.summary !== row.summary || cur.color !== row.color ||
      cur.time_zone !== row.time_zone || cur.access_role !== row.access_role ||
      cur.is_primary !== row.is_primary || cur.description !== row.description;
    if (changed) toUpsert.push(cur ? row : { ...row, sort_order: g.primary ? -1 : i });
  });
  if (toUpsert.length) {
    const { error } = await db.from("calendars").upsert(toUpsert, { onConflict: "user_id,google_calendar_id" });
    if (error) throw error;
  }
  const liveIds = new Set(gcals.map((g) => g.id));
  const gone = existing!.filter((c) => !liveIds.has(c.google_calendar_id)).map((c) => c.id);
  if (gone.length) {
    const { error } = await db.from("calendars").delete().in("id", gone);
    if (error) throw error;
  }

  // 2. Events per calendar.
  const { data: cals, error: calErr } = await db.from("calendars")
    .select("id, google_calendar_id, sync_enabled, sync_token, last_full_sync_at")
    .eq("user_id", acct.user_id)
    .eq("sync_enabled", true);
  if (calErr) throw calErr;

  for (const cal of cals!) {
    stats.calendars++;
    const stale = !cal.last_full_sync_at ||
      Date.now() - new Date(cal.last_full_sync_at).getTime() > FULL_RESYNC_EVERY_MS;
    let syncToken = stale ? null : cal.sync_token;
    let page;
    try {
      page = await fetchEvents(tok.token, cal.google_calendar_id, syncToken);
    } catch (e) {
      if (!(e instanceof SyncTokenExpired)) throw e;
      syncToken = null;
      page = await fetchEvents(tok.token, cal.google_calendar_id, null);
    }
    const full = syncToken === null;

    const { data: rows, error: rowsErr } = await db.from("events")
      .select("id, google_event_id, etag").eq("calendar_id", cal.id);
    if (rowsErr) throw rowsErr;
    const known = new Map(rows!.map((r) => [r.google_event_id, r]));

    const upserts: ReturnType<typeof mapEvent>[] = [];
    const deletes: string[] = [];
    const seen = new Set<string>();
    for (const item of page.items) {
      if (item.status === "cancelled") {
        const k = known.get(item.id);
        if (k) deletes.push(k.id);
        continue;
      }
      if (!item.start) continue;
      seen.add(item.id);
      if (known.get(item.id)?.etag === item.etag) continue; // unchanged
      upserts.push(mapEvent(item, acct.user_id, cal.id));
    }
    if (full) {
      for (const [gid, r] of known) if (!seen.has(gid)) deletes.push(r.id);
    }

    for (let i = 0; i < upserts.length; i += 500) {
      const { error } = await db.from("events")
        .upsert(upserts.slice(i, i + 500), { onConflict: "calendar_id,google_event_id" });
      if (error) throw error;
    }
    for (let i = 0; i < deletes.length; i += 500) {
      const { error } = await db.from("events").delete().in("id", deletes.slice(i, i + 500));
      if (error) throw error;
    }
    stats.upserted += upserts.length;
    stats.deleted += deletes.length;

    const now = new Date().toISOString();
    await db.from("calendars").update({
      sync_token: page.nextSyncToken || null,
      last_synced_at: now,
      ...(full ? { last_full_sync_at: now } : {}),
    }).eq("id", cal.id);
  }
  return stats;
}

function fetchEvents(token: string, calendarId: string, syncToken: string | null) {
  if (syncToken) return listEvents(token, calendarId, { syncToken });
  const now = Date.now();
  return listEvents(token, calendarId, {
    timeMin: new Date(now - FULL_SYNC_PAST_DAYS * 86400_000).toISOString(),
    timeMax: new Date(now + FULL_SYNC_FUTURE_DAYS * 86400_000).toISOString(),
  });
}
