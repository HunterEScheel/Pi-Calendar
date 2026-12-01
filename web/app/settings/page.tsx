import { redirect } from "next/navigation";
import { getSession } from "@/lib/supabase/server";
import SettingsClient from "@/components/SettingsClient";
import { CALENDAR_COLUMNS, type Calendar, type Device } from "@/lib/types";
import type { Profile } from "@/lib/auth";

export default async function SettingsPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.canWrite) redirect(session.canRead ? "/" : "/pending"); // settings are admin-only
  const { db } = session;
  const [{ data: calendars }, { data: devices }, { data: people }] = await Promise.all([
    db.from("calendars").select(CALENDAR_COLUMNS).order("sort_order").order("name"),
    db.from("devices")
      .select("id, name, timezone, days, day_start_hour, day_end_hour, last_seen_at, created_at")
      .order("created_at"),
    db.from("users").select("id, email, name, is_approved, is_admin").order("created_at"),
  ]);
  return (
    <SettingsClient
      userId={session.user.id}
      initialPeople={(people ?? []) as Profile[]}
      initialCalendars={(calendars ?? []) as Calendar[]}
      initialDevices={(devices ?? []) as Device[]}
    />
  );
}
