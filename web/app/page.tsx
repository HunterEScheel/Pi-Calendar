import { redirect } from "next/navigation";
import { getUser, supabaseServer } from "@/lib/supabase/server";
import CalendarApp from "@/components/CalendarApp";
import type { Calendar } from "@/lib/types";

export default async function Home() {
  const user = await getUser();
  if (!user) redirect("/login");
  const supabase = await supabaseServer();
  const { data: calendars } = await supabase.from("calendars")
    .select("id, google_calendar_id, summary, display_name, description, color, time_zone, access_role, is_primary, show_on_web, show_on_pi, sync_enabled, sort_order, last_synced_at")
    .order("sort_order").order("summary");
  return <CalendarApp userId={user.id} email={user.email ?? ""} initialCalendars={(calendars ?? []) as Calendar[]} />;
}
