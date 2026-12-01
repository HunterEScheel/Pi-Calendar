import { redirect } from "next/navigation";
import { getSession } from "@/lib/supabase/server";
import SettingsClient from "@/components/SettingsClient";
import { CALENDAR_COLUMNS, type Calendar, type Device } from "@/lib/types";

export default async function SettingsPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  const { db } = session;
  const [{ data: calendars }, { data: devices }] = await Promise.all([
    db.from("calendars").select(CALENDAR_COLUMNS).order("sort_order").order("name"),
    db.from("devices")
      .select("id, name, timezone, days, day_start_hour, day_end_hour, last_seen_at, created_at")
      .eq("user_id", session.user.id)
      .order("created_at"),
  ]);
  return (
    <SettingsClient
      userId={session.user.id}
      initialCalendars={(calendars ?? []) as Calendar[]}
      initialDevices={(devices ?? []) as Device[]}
    />
  );
}
