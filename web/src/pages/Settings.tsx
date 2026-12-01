import { useEffect, useState } from "react";
import { useAuth } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import type { Profile } from "@/lib/auth";
import { CALENDAR_COLUMNS, type Calendar, type Device } from "@/lib/types";
import SettingsClient from "@/components/SettingsClient";

export default function SettingsPage() {
  const auth = useAuth();
  const [data, setData] = useState<{ calendars: Calendar[]; devices: Device[]; people: Profile[] } | null>(null);

  useEffect(() => {
    Promise.all([
      supabase.from("calendars").select(CALENDAR_COLUMNS).order("sort_order").order("name"),
      supabase.from("devices").select("id, name, timezone, days, day_start_hour, day_end_hour, last_seen_at, created_at").order("created_at"),
      supabase.from("users").select("id, email, name, is_approved, is_admin").order("created_at"),
    ]).then(([c, d, p]) =>
      setData({
        calendars: (c.data ?? []) as Calendar[],
        devices: (d.data ?? []) as Device[],
        people: (p.data ?? []) as Profile[],
      }),
    );
  }, []);

  if (!data) return <div className="grid min-h-dvh place-items-center text-sm text-muted">Loading…</div>;
  return (
    <SettingsClient
      userId={auth.session!.user.id}
      initialPeople={data.people}
      initialCalendars={data.calendars}
      initialDevices={data.devices}
    />
  );
}
