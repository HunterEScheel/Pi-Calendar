import { redirect } from "next/navigation";
import { getSession } from "@/lib/supabase/server";
import { displayName } from "@/lib/auth";
import CalendarApp from "@/components/CalendarApp";
import { CALENDAR_COLUMNS, PALETTE, type Calendar } from "@/lib/types";

export default async function Home() {
  const session = await getSession();
  if (!session) redirect("/login");
  const { db, user } = session;
  let { data: calendars } = await db.from("calendars").select(CALENDAR_COLUMNS).order("sort_order").order("name");
  if (!calendars?.length) {
    // First visit: give the user a calendar to start with.
    const { data } = await db.from("calendars")
      .insert({ user_id: user.id, name: "Personal", color: PALETTE[0] })
      .select(CALENDAR_COLUMNS);
    calendars = data;
  }
  return <CalendarApp userId={user.id} userName={displayName(user)} initialCalendars={(calendars ?? []) as Calendar[]} />;
}
