// Daily job (pg_cron, see api/cron.sql): keeps ~2 years of occurrences
// materialized for every repeating event. Authenticated with a token the
// database generated itself (picalendar.app_secrets), so nobody has to manage it.
import { adminClient, json, safeEqual } from "../_shared/admin.ts";
import { extendAllSeries } from "../_shared/events.ts";

Deno.serve(async (req) => {
  const admin = adminClient();
  const { data } = await admin.from("app_secrets").select("value").eq("name", "cron_token").maybeSingle();
  const token = (req.headers.get("x-cron-token") ?? "");
  if (!data?.value || !safeEqual(token, data.value)) return json({ error: "unauthorized" }, 401);
  return json(await extendAllSeries(admin));
});
