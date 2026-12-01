import { redirect } from "next/navigation";
import { getUser, supabaseServer } from "@/lib/supabase/server";
import SettingsClient from "@/components/SettingsClient";
import type { Calendar, Device } from "@/lib/types";

export default async function SettingsPage() {
  const user = await getUser();
  if (!user) redirect("/login");
  const supabase = await supabaseServer();
  const [{ data: calendars }, { data: devices }] = await Promise.all([
    supabase.from("calendars")
      .select("id, google_calendar_id, summary, display_name, description, color, time_zone, access_role, is_primary, show_on_web, show_on_pi, sync_enabled, sort_order, last_synced_at")
      .order("sort_order").order("summary"),
    supabase.from("devices")
      .select("id, name, timezone, days, day_start_hour, day_end_hour, last_seen_at, created_at")
      .order("created_at"),
  ]);
  return <SettingsClient initialCalendars={(calendars ?? []) as Calendar[]} initialDevices={(devices ?? []) as Device[]} />;
}
