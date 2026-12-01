-- Pi Calendar schema.
-- Every instant is stored as timestamptz (UTC). Clients convert to local time.
-- All-day events are not instants: they also carry start_date / end_date (end exclusive),
-- and start_at / end_at hold UTC midnight of those dates for range queries only.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Google OAuth credentials. Server-only: RLS on, no policies, so only the
-- service role (edge functions, Next.js server routes) can read it.
-- ---------------------------------------------------------------------------
create table public.google_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  google_email text,
  refresh_token text not null,
  access_token text,
  access_token_expires_at timestamptz,
  needs_reauth boolean not null default false,
  last_sync_at timestamptz,
  last_sync_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.google_accounts enable row level security;

-- ---------------------------------------------------------------------------
-- Calendars mirrored from Google calendarList.
-- ---------------------------------------------------------------------------
create table public.calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  google_calendar_id text not null,
  summary text not null,
  display_name text,                 -- user override of summary
  description text,
  color text not null default '#4285f4',
  time_zone text,
  access_role text not null default 'reader',
  is_primary boolean not null default false,
  show_on_web boolean not null default true,
  show_on_pi boolean not null default true,
  sync_enabled boolean not null default true,
  sort_order integer not null default 0,
  sync_token text,
  last_full_sync_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, google_calendar_id)
);
create index calendars_user_idx on public.calendars (user_id);

-- ---------------------------------------------------------------------------
-- Events (single instances; recurring events are expanded by Google).
-- ---------------------------------------------------------------------------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  calendar_id uuid not null references public.calendars (id) on delete cascade,
  google_event_id text not null,
  recurring_event_id text,
  etag text,
  status text not null default 'confirmed',
  title text not null default '(No title)',
  description text,
  location text,
  html_link text,
  conference_url text,
  organizer_email text,
  attendees jsonb not null default '[]'::jsonb,
  color text,                        -- per-event color override (hex)
  transparency text not null default 'opaque', -- 'transparent' = shows as free
  all_day boolean not null default false,
  start_at timestamptz not null,
  end_at timestamptz not null,
  start_date date,
  end_date date,
  google_updated_at timestamptz,
  -- App-only fields (never overwritten by sync):
  completed_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (calendar_id, google_event_id),
  check (end_at >= start_at)
);
create index events_user_range_idx on public.events (user_id, start_at, end_at);
create index events_calendar_idx on public.events (calendar_id);

-- ---------------------------------------------------------------------------
-- Pi devices. A device generates its own secret and only ever sends its hash
-- at pairing time; afterwards it authenticates feed calls with the secret.
-- `channel` names the public Realtime broadcast topic the device listens on.
-- It only ever carries "something changed" pings, never data.
-- ---------------------------------------------------------------------------
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade, -- null until paired
  name text not null default 'Pi Calendar',
  secret_hash text not null unique,
  channel text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  pair_code text unique,
  pair_expires_at timestamptz,
  timezone text not null default 'UTC',
  days integer not null default 3 check (days between 1 and 7),
  day_start_hour integer not null default 7 check (day_start_hour between 0 and 23),
  day_end_hour integer not null default 22 check (day_end_hour between 1 and 24),
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  check (day_end_hour > day_start_hour)
);
create index devices_user_idx on public.devices (user_id);

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger google_accounts_touch before update on public.google_accounts
  for each row execute function public.touch_updated_at();
create trigger calendars_touch before update on public.calendars
  for each row execute function public.touch_updated_at();
create trigger events_touch before update on public.events
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.calendars enable row level security;
alter table public.events enable row level security;
alter table public.devices enable row level security;

create policy "own calendars: read" on public.calendars
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "own calendars: update" on public.calendars
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "own events: read" on public.events
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "own events: update" on public.events
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "own devices: read" on public.devices
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "own devices: update" on public.devices
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "own devices: delete" on public.devices
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Column-level limits: clients may only touch user preference columns.
-- Inserts / sync-owned columns go through the service role.
revoke insert, update, delete on public.calendars from anon, authenticated;
grant update (display_name, show_on_web, show_on_pi, sync_enabled, sort_order)
  on public.calendars to authenticated;

revoke insert, update, delete on public.events from anon, authenticated;
grant update (completed_at, notes) on public.events to authenticated;

revoke select, insert, update on public.devices from anon, authenticated;
-- secret_hash deliberately not selectable.
grant select (id, user_id, name, channel, timezone, days, day_start_hour, day_end_hour,
              last_seen_at, created_at)
  on public.devices to authenticated;
grant update (name, timezone, days, day_start_hour, day_end_hour)
  on public.devices to authenticated;

revoke all on public.google_accounts from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Realtime
--  * Web clients: postgres_changes on events/calendars (RLS-filtered).
--  * Pi devices: public broadcast ping on topic 'device-<channel>'.
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.events, public.calendars;

-- Statement-level: one ping per affected user's device per statement, no matter
-- how many rows a sync upserts.
create or replace function public.ping_devices_for_changed_rows()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in
    select distinct d.channel
    from public.devices d
    where d.user_id in (select distinct c.user_id from changed_rows c)
  loop
    perform realtime.send('{}'::jsonb, 'changed', 'device-' || r.channel, false);
  end loop;
  return null;
end $$;

-- Transition tables only allow one event per trigger, hence three each.
create trigger events_ping_ins after insert on public.events
  referencing new table as changed_rows
  for each statement execute function public.ping_devices_for_changed_rows();
create trigger events_ping_upd after update on public.events
  referencing new table as changed_rows
  for each statement execute function public.ping_devices_for_changed_rows();
create trigger events_ping_del after delete on public.events
  referencing old table as changed_rows
  for each statement execute function public.ping_devices_for_changed_rows();

create trigger calendars_ping_ins after insert on public.calendars
  referencing new table as changed_rows
  for each statement execute function public.ping_devices_for_changed_rows();
-- Calendar updates: only display-relevant columns ping (sync bookkeeping such as
-- sync_token / last_synced_at changes every poll and must stay silent).
create or replace function public.ping_devices_for_calendar_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select d.channel from public.devices d where d.user_id = new.user_id loop
    perform realtime.send('{}'::jsonb, 'changed', 'device-' || r.channel, false);
  end loop;
  return null;
end $$;

create trigger calendars_ping_upd after update on public.calendars
  for each row
  when (
    old.summary is distinct from new.summary
    or old.display_name is distinct from new.display_name
    or old.color is distinct from new.color
    or old.show_on_pi is distinct from new.show_on_pi
    or old.sort_order is distinct from new.sort_order
  )
  execute function public.ping_devices_for_calendar_row();
create trigger calendars_ping_del after delete on public.calendars
  referencing old table as changed_rows
  for each statement execute function public.ping_devices_for_changed_rows();

-- Device setting changes ping that one device. Row-level with a WHEN clause so
-- the feed's own last_seen_at writes never cause a ping -> refetch loop.
create or replace function public.ping_device_on_settings_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'device-' || new.channel, false);
  return null;
end $$;

create trigger devices_ping_upd after update on public.devices
  for each row
  when (
    old.user_id is distinct from new.user_id
    or old.name is distinct from new.name
    or old.timezone is distinct from new.timezone
    or old.days is distinct from new.days
    or old.day_start_hour is distinct from new.day_start_hour
    or old.day_end_hour is distinct from new.day_end_hour
  )
  execute function public.ping_device_on_settings_change();

revoke execute on function public.ping_devices_for_changed_rows() from public, anon, authenticated;
revoke execute on function public.ping_device_on_settings_change() from public, anon, authenticated;
revoke execute on function public.ping_devices_for_calendar_row() from public, anon, authenticated;
