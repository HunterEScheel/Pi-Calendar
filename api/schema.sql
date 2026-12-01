-- Pi Calendar database setup for a SHARED Supabase project.
-- Everything lives in its own schema, `picalendar`, so it never collides with other apps.
-- Run the whole file once in the SQL editor (or via the Supabase MCP / psql).
-- Then add `picalendar` to Project Settings -> Data API -> Exposed schemas.
--
-- Storage rules: instants are timestamptz (UTC). All-day events are dates
-- (start_date / end_date, end exclusive); their start_at / end_at hold UTC
-- midnight of those dates only so range queries work.

create schema if not exists picalendar;
grant usage on schema picalendar to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists picalendar.calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  description text,
  color text not null default '#4285f4' check (color ~ '^#[0-9a-fA-F]{6}$'),
  show_on_web boolean not null default true,
  show_on_pi boolean not null default true,
  sort_order integer not null default 0,
  source text not null default 'local' check (source in ('local', 'ics')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calendars_user_idx on picalendar.calendars (user_id);

-- A recurring event: RRULE expanded in wall-clock time of `time_zone`, then
-- materialized into picalendar.events for a rolling window.
create table if not exists picalendar.event_series (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  calendar_id uuid not null references picalendar.calendars (id) on delete cascade,
  ical_uid text,
  title text not null default '(No title)',
  description text,
  location text,
  conference_url text,
  color text,
  transparency text not null default 'opaque' check (transparency in ('opaque', 'transparent')),
  all_day boolean not null default false,
  rrule text not null,
  dtstart_local timestamp not null,          -- wall clock, no zone
  time_zone text not null,                   -- IANA
  duration_minutes integer not null default 60 check (duration_minutes >= 0),
  duration_days integer not null default 1 check (duration_days >= 1),
  exdates timestamptz[] not null default '{}',
  materialized_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (calendar_id, ical_uid)
);
create index if not exists event_series_user_idx on picalendar.event_series (user_id);

create table if not exists picalendar.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  calendar_id uuid not null references picalendar.calendars (id) on delete cascade,
  series_id uuid references picalendar.event_series (id) on delete cascade,
  original_start timestamptz,               -- occurrence id within its series
  is_exception boolean not null default false,
  ical_uid text,                             -- imported one-off events only
  title text not null default '(No title)',
  description text,
  location text,
  conference_url text,
  color text,
  transparency text not null default 'opaque' check (transparency in ('opaque', 'transparent')),
  all_day boolean not null default false,
  start_at timestamptz not null,
  end_at timestamptz not null,
  start_date date,
  end_date date,
  completed_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at >= start_at),
  check (not all_day or (start_date is not null and end_date is not null)),
  unique (series_id, original_start),
  unique (calendar_id, ical_uid)
);
create index if not exists events_user_range_idx on picalendar.events (user_id, start_at, end_at);
create index if not exists events_calendar_idx on picalendar.events (calendar_id);
create index if not exists events_series_idx on picalendar.events (series_id);

-- Pi devices. A device generates its own secret and only sends its hash when
-- pairing; `channel` names the public Realtime topic carrying "changed" pings.
create table if not exists picalendar.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade, -- null until paired
  name text not null default 'Pi Calendar',
  secret_hash text not null unique,
  channel text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  pair_code text unique,
  pair_expires_at timestamptz,
  timezone text not null default 'UTC',
  days integer not null default 2 check (days between 1 and 7),
  day_start_hour integer not null default 7 check (day_start_hour between 0 and 23),
  day_end_hour integer not null default 22 check (day_end_hour between 1 and 24),
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  check (day_end_hour > day_start_hour)
);
create index if not exists devices_user_idx on picalendar.devices (user_id);

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------
create or replace function picalendar.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists calendars_touch on picalendar.calendars;
create trigger calendars_touch before update on picalendar.calendars
  for each row execute function picalendar.touch_updated_at();
drop trigger if exists event_series_touch on picalendar.event_series;
create trigger event_series_touch before update on picalendar.event_series
  for each row execute function picalendar.touch_updated_at();
drop trigger if exists events_touch on picalendar.events;
create trigger events_touch before update on picalendar.events
  for each row execute function picalendar.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Privileges + RLS
-- ---------------------------------------------------------------------------
revoke all on all tables in schema picalendar from anon;
grant all on all tables in schema picalendar to service_role;
grant select, insert, update, delete on picalendar.calendars, picalendar.event_series, picalendar.events
  to authenticated;

-- Devices: users read/rename/configure/delete their own; only the service role
-- creates or pairs them. secret_hash is never selectable by clients.
revoke all on picalendar.devices from authenticated;
grant select (id, user_id, name, channel, timezone, days, day_start_hour, day_end_hour, last_seen_at, created_at),
      update (name, timezone, days, day_start_hour, day_end_hour),
      delete
  on picalendar.devices to authenticated;

alter table picalendar.calendars enable row level security;
alter table picalendar.event_series enable row level security;
alter table picalendar.events enable row level security;
alter table picalendar.devices enable row level security;

create or replace function picalendar.owns_calendar(cal uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from picalendar.calendars c where c.id = cal and c.user_id = (select auth.uid()));
$$;
revoke execute on function picalendar.owns_calendar(uuid) from public, anon;
grant execute on function picalendar.owns_calendar(uuid) to authenticated;

drop policy if exists "own calendars" on picalendar.calendars;
create policy "own calendars" on picalendar.calendars for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own series" on picalendar.event_series;
create policy "own series" on picalendar.event_series for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and picalendar.owns_calendar(calendar_id));

drop policy if exists "own events" on picalendar.events;
create policy "own events" on picalendar.events for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and picalendar.owns_calendar(calendar_id));

drop policy if exists "own devices: read" on picalendar.devices;
create policy "own devices: read" on picalendar.devices for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "own devices: update" on picalendar.devices;
create policy "own devices: update" on picalendar.devices for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "own devices: delete" on picalendar.devices;
create policy "own devices: delete" on picalendar.devices for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Realtime
--  * Web: postgres_changes on events + calendars (RLS-filtered).
--  * Pi: public broadcast ping on topic 'picalendar-device-<channel>' (no data).
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                 and schemaname = 'picalendar' and tablename = 'events') then
    alter publication supabase_realtime add table picalendar.events;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                 and schemaname = 'picalendar' and tablename = 'calendars') then
    alter publication supabase_realtime add table picalendar.calendars;
  end if;
end $$;

create or replace function picalendar.ping_user_devices(uids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select d.channel from picalendar.devices d where d.user_id = any (uids) loop
    perform realtime.send('{}'::jsonb, 'changed', 'picalendar-device-' || r.channel, false);
  end loop;
end $$;

-- Statement-level so a bulk import pings once per statement, not once per row.
create or replace function picalendar.ping_changed_rows()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform picalendar.ping_user_devices(array(select distinct c.user_id from changed_rows c));
  return null;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array['events', 'calendars'] loop
    execute format('drop trigger if exists %1$s_ping_ins on picalendar.%1$s', t);
    execute format('drop trigger if exists %1$s_ping_upd on picalendar.%1$s', t);
    execute format('drop trigger if exists %1$s_ping_del on picalendar.%1$s', t);
    execute format('create trigger %1$s_ping_ins after insert on picalendar.%1$s referencing new table as changed_rows
                    for each statement execute function picalendar.ping_changed_rows()', t);
    execute format('create trigger %1$s_ping_upd after update on picalendar.%1$s referencing new table as changed_rows
                    for each statement execute function picalendar.ping_changed_rows()', t);
    execute format('create trigger %1$s_ping_del after delete on picalendar.%1$s referencing old table as changed_rows
                    for each statement execute function picalendar.ping_changed_rows()', t);
  end loop;
end $$;

-- Device setting changes ping that device. Row-level WHEN clause so the feed's
-- own last_seen_at writes never cause a ping -> refetch loop.
create or replace function picalendar.ping_device_on_settings_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'picalendar-device-' || new.channel, false);
  return null;
end $$;

drop trigger if exists devices_ping_upd on picalendar.devices;
create trigger devices_ping_upd after update on picalendar.devices
  for each row
  when (
    old.user_id is distinct from new.user_id
    or old.name is distinct from new.name
    or old.timezone is distinct from new.timezone
    or old.days is distinct from new.days
    or old.day_start_hour is distinct from new.day_start_hour
    or old.day_end_hour is distinct from new.day_end_hour
  )
  execute function picalendar.ping_device_on_settings_change();

revoke execute on function picalendar.ping_user_devices(uuid[]) from public, anon, authenticated;
revoke execute on function picalendar.ping_changed_rows() from public, anon, authenticated;
revoke execute on function picalendar.ping_device_on_settings_change() from public, anon, authenticated;
revoke execute on function picalendar.touch_updated_at() from public, anon, authenticated;
