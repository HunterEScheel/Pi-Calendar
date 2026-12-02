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
        const uid = auth.session!.user.id;
        await supabase.from("calendars").insert([
          { user_id: uid, name: "Everyone", color: "#8e24aa", spans_all: true, sort_order: -1 },
          { user_id: uid, name: "Personal", color: PALETTE[0], sort_order: 0 },
        ]);
        const res = await supabase.from("calendars").select(CALENDAR_COLUMNS).order("sort_order").order("name");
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
