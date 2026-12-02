-- Pi Calendar database setup for a SHARED Supabase project.
-- Everything lives in its own schema, `picalendar`, so it never collides with other apps.
-- Run the whole file once in the SQL editor (or via the Supabase MCP / psql).
-- Then add `picalendar` to Project Settings -> Data API -> Exposed schemas.
--
-- Access: one shared calendar for the household/group. picalendar.users decides
-- who gets in: is_approved = read everything, is_admin = write everything.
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


-- People allowed into this app (the auth.users list is shared with other apps).
-- A row is created on first sign-in (via the website); an admin approves it.
create table if not exists picalendar.users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  name text,
  is_approved boolean not null default false, -- read access
  is_admin boolean not null default false,    -- write access (implies read)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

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
drop trigger if exists users_touch on picalendar.users;
create trigger users_touch before update on picalendar.users
  for each row execute function picalendar.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Access helpers. Policies call these as (select picalendar.is_x()) so Postgres
-- evaluates them once per statement, not per row; the users table is tiny and
-- rarely changes, so this is effectively a cached lookup.
-- ---------------------------------------------------------------------------
create or replace function picalendar.is_approved()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.is_approved or u.is_admin from picalendar.users u where u.id = (select auth.uid())), false);
$$;

create or replace function picalendar.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.is_admin from picalendar.users u where u.id = (select auth.uid())), false);
$$;

revoke execute on function picalendar.is_approved() from public, anon;
revoke execute on function picalendar.is_admin() from public, anon;
grant execute on function picalendar.is_approved() to authenticated;
grant execute on function picalendar.is_admin() to authenticated;

-- Never leave the app without an admin.
create or replace function picalendar.keep_one_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from picalendar.users where is_admin) then
    raise exception 'At least one admin is required';
  end if;
  return null;
end $$;
drop trigger if exists users_keep_admin on picalendar.users;
create constraint trigger users_keep_admin after update or delete on picalendar.users
  deferrable initially deferred
  for each row when (old.is_admin) execute function picalendar.keep_one_admin();
revoke execute on function picalendar.keep_one_admin() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Privileges + RLS
-- ---------------------------------------------------------------------------
revoke all on all tables in schema picalendar from anon;
grant all on all tables in schema picalendar to service_role;
grant select, insert, update, delete on picalendar.calendars, picalendar.event_series, picalendar.events
  to authenticated;

-- users: everyone reads their own row (to learn their status); admins read all
-- and change approval/admin flags. Rows are created by the server on sign-in.
revoke all on picalendar.users from authenticated;
grant select, update (name, is_approved, is_admin), delete on picalendar.users to authenticated;

-- devices: admins manage; only the service role creates or pairs them.
-- secret_hash is never selectable by clients.
revoke all on picalendar.devices from authenticated;
grant select (id, user_id, name, channel, timezone, days, day_start_hour, day_end_hour, last_seen_at, created_at),
      update (name, timezone, days, day_start_hour, day_end_hour),
      delete
  on picalendar.devices to authenticated;

alter table picalendar.users enable row level security;
alter table picalendar.calendars enable row level security;
alter table picalendar.event_series enable row level security;
alter table picalendar.events enable row level security;
alter table picalendar.devices enable row level security;

-- Drop policies from the earlier per-user version (safe if absent).
drop policy if exists "own calendars" on picalendar.calendars;
drop policy if exists "own series" on picalendar.event_series;
drop policy if exists "own events" on picalendar.events;
drop policy if exists "own devices: read" on picalendar.devices;
drop policy if exists "own devices: update" on picalendar.devices;
drop policy if exists "own devices: delete" on picalendar.devices;
drop function if exists picalendar.owns_calendar(uuid);

drop policy if exists "users: read self or admin" on picalendar.users;
create policy "users: read self or admin" on picalendar.users for select to authenticated
  using (id = (select auth.uid()) or (select picalendar.is_admin()));
drop policy if exists "users: admin update" on picalendar.users;
create policy "users: admin update" on picalendar.users for update to authenticated
  using ((select picalendar.is_admin())) with check ((select picalendar.is_admin()));
drop policy if exists "users: admin delete" on picalendar.users;
create policy "users: admin delete" on picalendar.users for delete to authenticated
  using ((select picalendar.is_admin()));

do $$
declare
  t text;
begin
  foreach t in array array['calendars', 'event_series', 'events'] loop
    execute format('drop policy if exists "approved read" on picalendar.%I', t);
    execute format('create policy "approved read" on picalendar.%I for select to authenticated
                    using ((select picalendar.is_approved()))', t);
    execute format('drop policy if exists "admin insert" on picalendar.%I', t);
    execute format('create policy "admin insert" on picalendar.%I for insert to authenticated
                    with check ((select picalendar.is_admin()))', t);
    execute format('drop policy if exists "admin update" on picalendar.%I', t);
    execute format('create policy "admin update" on picalendar.%I for update to authenticated
                    using ((select picalendar.is_admin())) with check ((select picalendar.is_admin()))', t);
    execute format('drop policy if exists "admin delete" on picalendar.%I', t);
    execute format('create policy "admin delete" on picalendar.%I for delete to authenticated
                    using ((select picalendar.is_admin()))', t);
  end loop;
end $$;

drop policy if exists "devices: admin read" on picalendar.devices;
create policy "devices: admin read" on picalendar.devices for select to authenticated
  using ((select picalendar.is_admin()));
drop policy if exists "devices: admin update" on picalendar.devices;
create policy "devices: admin update" on picalendar.devices for update to authenticated
  using ((select picalendar.is_admin())) with check ((select picalendar.is_admin()));
drop policy if exists "devices: admin delete" on picalendar.devices;
create policy "devices: admin delete" on picalendar.devices for delete to authenticated
  using ((select picalendar.is_admin()));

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

drop function if exists picalendar.ping_user_devices(uuid[]); -- from the per-user version

-- The calendar is shared, so any change pings every paired device.
-- Statement-level so a bulk import pings once per statement, not once per row.
create or replace function picalendar.ping_changed_rows()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  if not exists (select 1 from changed_rows) then
    return null; -- e.g. an UPDATE that matched nothing
  end if;
  for r in select d.channel from picalendar.devices d where d.user_id is not null loop
    perform realtime.send('{}'::jsonb, 'changed', 'picalendar-device-' || r.channel, false);
  end loop;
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

revoke execute on function picalendar.ping_changed_rows() from public, anon, authenticated;
revoke execute on function picalendar.ping_device_on_settings_change() from public, anon, authenticated;
revoke execute on function picalendar.touch_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPCs called by the website (no server of its own: it's a static Vite app)
-- ---------------------------------------------------------------------------

-- Called after every sign-in: creates/refreshes the caller's users row (never
-- touches approval flags) and returns it. Requires a Discord identity.
create or replace function picalendar.register_me()
returns picalendar.users language plpgsql security definer set search_path = '' as $$
declare
  u auth.users;
  r picalendar.users;
begin
  select * into u from auth.users where id = (select auth.uid());
  if u.id is null then
    raise exception 'Not signed in';
  end if;
  if not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'discord') then
    raise exception 'discord_required';
  end if;
  insert into picalendar.users (id, email, name)
  values (
    u.id,
    u.email,
    coalesce(u.raw_user_meta_data -> 'custom_claims' ->> 'global_name', u.raw_user_meta_data ->> 'full_name',
             u.raw_user_meta_data ->> 'name', u.email)
  )
  on conflict (id) do update set email = excluded.email
  returning * into r;
  return r;
end $$;
revoke execute on function picalendar.register_me() from public, anon;
grant execute on function picalendar.register_me() to authenticated;

-- Pairs a Pi showing `code` (admins only).
create or replace function picalendar.claim_device(code text, tz text default null, device_name text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  d record;
begin
  if not picalendar.is_admin() then
    raise exception 'Only admins can pair displays';
  end if;
  update picalendar.devices
     set user_id = (select auth.uid()),
         pair_code = null,
         pair_expires_at = null,
         timezone = coalesce(nullif(trim(tz), ''), timezone),
         name = coalesce(nullif(trim(device_name), ''), name)
   where pair_code = upper(trim(code)) and user_id is null and pair_expires_at > now()
  returning id, name into d;
  if d.id is null then
    raise exception 'Code not found or expired. Restart pairing on the Pi.';
  end if;
  return json_build_object('id', d.id, 'name', d.name);
end $$;
revoke execute on function picalendar.claim_device(text, text, text) from public, anon;
grant execute on function picalendar.claim_device(text, text, text) to authenticated;

-- Server-only secrets the database generates for itself (e.g. the token the
-- daily cron job uses to call the extend-series function). Nobody has to
-- copy or remember these.
create table if not exists picalendar.app_secrets (
  name text primary key,
  value text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);
alter table picalendar.app_secrets enable row level security; -- no policies: service role only
revoke all on picalendar.app_secrets from anon, authenticated;
insert into picalendar.app_secrets (name) values ('cron_token') on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Where we are. Admins maintain a list of locations (one is the default, e.g.
-- Home); a day either points at a location or falls back to the default.
-- ---------------------------------------------------------------------------
create table if not exists picalendar.locations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 120),
  color text not null default '#f59e0b' check (color ~ '^#[0-9a-fA-F]{6}$'),
  is_default boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists locations_one_default on picalendar.locations (is_default) where is_default;

-- Earlier draft stored free text per day; replace it if present.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'picalendar' and table_name = 'day_locations' and column_name = 'location') then
    drop table picalendar.day_locations;
  end if;
end $$;
drop table if exists picalendar.app_settings;

-- One row per (day, person): where that calendar's person is that day. Days
-- without a row fall back to the default location. (calendar_id null rows were
-- household-wide picks in an earlier version; they're converted below.)
create table if not exists picalendar.day_locations (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  calendar_id uuid references picalendar.calendars (id) on delete cascade,
  location_id uuid not null references picalendar.locations (id) on delete cascade,
  updated_by uuid references auth.users (id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
-- Upgrade the earlier one-row-per-day version in place (keeps existing picks as household picks).
alter table picalendar.day_locations add column if not exists calendar_id uuid
  references picalendar.calendars (id) on delete cascade;
alter table picalendar.day_locations add column if not exists id uuid not null default gen_random_uuid();
do $$
begin
  if exists (select 1 from pg_constraint c
             join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
             where c.conrelid = 'picalendar.day_locations'::regclass and c.contype = 'p' and a.attname = 'day') then
    alter table picalendar.day_locations drop constraint day_locations_pkey;
    alter table picalendar.day_locations add primary key (id);
  end if;
end $$;
create unique index if not exists day_locations_day_who on picalendar.day_locations (day, calendar_id) nulls not distinct;
create index if not exists day_locations_location_idx on picalendar.day_locations (location_id);
create index if not exists day_locations_calendar_idx on picalendar.day_locations (calendar_id);

drop trigger if exists locations_touch on picalendar.locations;
create trigger locations_touch before update on picalendar.locations
  for each row execute function picalendar.touch_updated_at();
drop trigger if exists day_locations_touch on picalendar.day_locations;
create trigger day_locations_touch before update on picalendar.day_locations
  for each row execute function picalendar.touch_updated_at();

-- Making a location the default un-defaults the previous one (same statement).
create or replace function picalendar.set_default_location(loc uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not picalendar.is_admin() then
    raise exception 'Only admins can change locations';
  end if;
  update picalendar.locations set is_default = false where is_default and id <> loc;
  update picalendar.locations set is_default = true where id = loc;
end $$;
revoke execute on function picalendar.set_default_location(uuid) from public, anon;
grant execute on function picalendar.set_default_location(uuid) to authenticated;

grant select, insert, update, delete on picalendar.locations, picalendar.day_locations to authenticated;
grant all on picalendar.locations, picalendar.day_locations to service_role;
alter table picalendar.locations enable row level security;
alter table picalendar.day_locations enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['locations', 'day_locations'] loop
    execute format('drop policy if exists "approved read" on picalendar.%I', t);
    execute format('create policy "approved read" on picalendar.%I for select to authenticated
                    using ((select picalendar.is_approved()))', t);
    execute format('drop policy if exists "admin write" on picalendar.%I', t);
    execute format('create policy "admin write" on picalendar.%I for all to authenticated
                    using ((select picalendar.is_admin())) with check ((select picalendar.is_admin()))', t);

    -- Live updates: web via postgres_changes, Pi via the same "changed" ping.
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                   and schemaname = 'picalendar' and tablename = t) then
      execute format('alter publication supabase_realtime add table picalendar.%I', t);
    end if;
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

-- ---------------------------------------------------------------------------
-- Calendars that span all columns (e.g. "Everyone"): in the per-calendar column
-- views their events stretch across every column instead of getting their own.
-- ---------------------------------------------------------------------------
alter table picalendar.calendars add column if not exists spans_all boolean not null default false;

-- Create the "Everyone" calendar once an admin exists (no-op if one already spans all).
insert into picalendar.calendars (user_id, name, color, spans_all, sort_order)
select u.id, 'Everyone', '#8e24aa', true, -1
from picalendar.users u
where u.is_admin
  and not exists (select 1 from picalendar.calendars c where c.spans_all)
order by u.created_at
limit 1;

-- ---------------------------------------------------------------------------
-- Events on several calendars: calendar_id is the main one (color, ownership);
-- also_calendar_ids lists the others. In per-calendar column views the event
-- spans all of its calendars' columns.
-- ---------------------------------------------------------------------------
alter table picalendar.events add column if not exists also_calendar_ids uuid[] not null default '{}';
alter table picalendar.event_series add column if not exists also_calendar_ids uuid[] not null default '{}';
create index if not exists events_also_calendars_idx on picalendar.events using gin (also_calendar_ids);

-- Arrays can't have foreign keys: drop a deleted calendar from every list.
create or replace function picalendar.forget_deleted_calendar()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update picalendar.events set also_calendar_ids = array_remove(also_calendar_ids, old.id)
   where also_calendar_ids @> array[old.id];
  update picalendar.event_series set also_calendar_ids = array_remove(also_calendar_ids, old.id)
   where also_calendar_ids @> array[old.id];
  return old;
end $$;
revoke execute on function picalendar.forget_deleted_calendar() from public, anon, authenticated;
drop trigger if exists calendars_forget_deleted on picalendar.calendars;
create trigger calendars_forget_deleted before delete on picalendar.calendars
  for each row execute function picalendar.forget_deleted_calendar();

-- ---------------------------------------------------------------------------
-- SD card installer: registers a display up front (already paired), so a new
-- Pi boots straight into the calendar. The browser generates the device secret
-- and sends only its SHA-256 hash; the secret itself goes onto the SD card.
-- ---------------------------------------------------------------------------
create or replace function picalendar.preregister_device(secret_hash text, device_name text default null, tz text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  d record;
begin
  if not picalendar.is_admin() then
    raise exception 'Only admins can set up displays';
  end if;
  if secret_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid device key';
  end if;
  insert into picalendar.devices (user_id, secret_hash, name, timezone)
  values ((select auth.uid()), secret_hash, coalesce(nullif(trim(device_name), ''), 'Pi Calendar'),
          coalesce(nullif(trim(tz), ''), 'UTC'))
  returning id, name into d;
  return json_build_object('id', d.id, 'name', d.name);
end $$;
revoke execute on function picalendar.preregister_device(text, text, text) from public, anon;
grant execute on function picalendar.preregister_device(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Locations are per person only: turn any household-wide picks (calendar_id
-- null) into the same pick for every person, keeping personal picks as they are.
-- ---------------------------------------------------------------------------
insert into picalendar.day_locations (day, calendar_id, location_id)
select d.day, c.id, d.location_id
from picalendar.day_locations d
cross join picalendar.calendars c
where d.calendar_id is null and not c.spans_all
on conflict (day, calendar_id) do nothing;
delete from picalendar.day_locations where calendar_id is null;

-- ---------------------------------------------------------------------------
-- Locations can have a street address (shown with a map link).
-- ---------------------------------------------------------------------------
alter table picalendar.locations add column if not exists address text
  check (address is null or length(address) <= 300);

-- ---------------------------------------------------------------------------
-- First admin: sign in to the website once (that creates your row), then run:
--   update picalendar.users set is_approved = true, is_admin = true where email = 'you@example.com';
-- After that, approve everyone else from the website (Settings -> People).
-- ---------------------------------------------------------------------------
