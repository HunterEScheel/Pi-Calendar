import { useEffect, useState } from "react";
import { useAuth } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { displayName } from "@/lib/auth";
import { CALENDAR_COLUMNS, PALETTE, type Calendar } from "@/lib/types";
import CalendarApp from "@/components/CalendarApp";

export default function HomePage() {
  const auth = useAuth();
  const [calendars, setCalendars] = useState<Calendar[] | null>(null);

  useEffect(() => {
    (async () => {
      let { data } = await supabase.from("calendars").select(CALENDAR_COLUMNS).order("sort_order").order("name");
      if (!data?.length && auth.canWrite) {
        // First visit by an admin: start with one calendar.
        const res = await supabase.from("calendars")
          .insert({ user_id: auth.session!.user.id, name: "Personal", color: PALETTE[0] })
          .select(CALENDAR_COLUMNS);
        data = res.data;
      }
      setCalendars((data ?? []) as Calendar[]);
    })();
  }, [auth.canWrite, auth.session]);

  if (!calendars) return <div className="grid min-h-dvh place-items-center text-sm text-muted">Loading…</div>;
  return (
    <CalendarApp
      isAdmin={auth.canWrite}
      userName={auth.profile?.name ?? displayName(auth.session!.user)}
      initialCalendars={calendars}
    />
  );
}
