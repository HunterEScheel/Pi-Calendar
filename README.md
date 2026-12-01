# Pi Calendar

A self-contained calendar. There's no Google or other external calendar; you bring events in from `.ics` files. Three parts:

| Part | Folder | Runs on | What it does |
|---|---|---|---|
| **API** | `api/` | Your shared Supabase project (own `picalendar` schema) | Stores calendars and events in UTC, enforces per-user access with RLS, pushes changes over websockets, serves the Pi feed |
| **Website + PWA** | `web/` | Vercel (Next.js 16) | Discord sign-in with admin approval (approved = view, admin = edit). 1 day / 3 days / 1 week / 1 month views with prev/next, Today, jump-to-date, swipe and keyboard navigation. Create, edit and delete events, including **repeating events** (edit or delete one occurrence or the whole series). **Mark complete**, notes, **.ics import**, an **AI assistant** (OpenAI) that checks whether you're busy and adds events to a calendar you name. Manage calendars (name, color, order, show on web / Pi) and pair Pi displays |
| **Pi OS** | `pi/` | Raspberry Pi Zero W | Read-only 2-day kiosk display (today + tomorrow). Events are grouped by calendar (one lane per calendar inside each day, overlapping events side by side), with all-day events, a now line, "Now / Next", and extra info: location, link marker, completion ✓, notes |

```
 Web / PWA ──► Next.js API routes ──► Postgres (picalendar schema, UTC)
     ▲                                     │ triggers
     └──── postgres_changes (RLS) ◄────────┤
                                           ▼
 Pi Zero W ◄── broadcast "changed" ping ── realtime.send() ; Pi then refetches picalendar-device-feed
```

**Time:** instants are `timestamptz` (UTC). Browsers show local time. Each Pi uses the zone set for it on the website. All-day events are stored as dates and never shift. Repeating events expand in the wall-clock time of their zone, so "9am every Monday" stays at 9am across DST changes.

**Repeating events** are stored as a series (RRULE) and expanded into individual rows from 2 years back to 2 years ahead. A daily Vercel Cron keeps that window rolling forward. Editing "this event" detaches one occurrence. Editing "all events" regenerates the series and keeps completion marks and notes on occurrences that keep the same time.

**.ics import** handles Google, Outlook and Apple exports: IANA, VTIMEZONE and Windows zone ids, floating times, all-day events, RRULE, EXDATE, edited occurrences (RECURRENCE-ID) and cancelled occurrences. Importing the same file again updates events by UID instead of duplicating them.

---

## Setup

### 1. Supabase (your existing shared project)
Nothing here touches other apps. All tables, functions and triggers live in the `picalendar` schema, and edge functions are prefixed `picalendar-`.

1. **Database:** open the SQL editor, paste all of [`api/schema.sql`](api/schema.sql), and run it. It's safe to run again.
   (Don't use `supabase db push`. That would mix this app into your other apps' migration history.)
2. **Expose the schema:** Project Settings → **Data API** → **Exposed schemas** → add `picalendar` → Save.
3. **Discord login:**
   - In the [Discord Developer Portal](https://discord.com/developers/applications), click **New Application** → **OAuth2**. Copy the **Client ID**, reset and copy the **Client Secret**, and add the redirect `https://<project-ref>.supabase.co/auth/v1/callback`.
   - In Supabase → **Authentication → Sign In / Providers → Discord**, turn it on and paste the ID and secret.
   - In **Authentication → URL Configuration**, add `https://<your-app>.vercel.app/auth/callback` and `http://localhost:3000/auth/callback` to **Redirect URLs**. Leave your Site URL as it is if other apps use it.
4. **Realtime:** make sure public channels are allowed (Realtime → Settings). Pi devices listen on an unguessable topic that only carries "changed" pings.
5. **Edge functions** (for the Pi):
   ```bash
   cd api
   ```
   ```bash
   supabase link --project-ref <project-ref>
   ```
   ```bash
   supabase functions deploy picalendar-device-pair picalendar-device-feed
   ```
   In the dashboard, confirm **Verify JWT** is off for both. `config.toml` sets this.

### 2. Website (`web/`) on Vercel
Import the repo with **root directory `web`** and set the variables from [`web/.env.example`](web/.env.example):

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public |
| `SUPABASE_SECRET_KEY` | server only. Used for Pi pairing and the daily cron |
| `CRON_SECRET` | any long random string. Vercel Cron sends it to `/api/cron/extend-series` (schedule in `vercel.json`) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | AI assistant. The model defaults to `gpt-5` |

**Make yourself admin (once):** sign in on the website. You'll see "Waiting for approval", and your row is now in `picalendar.users`. Then run this in the Supabase SQL editor:
```sql
update picalendar.users set is_approved = true, is_admin = true where email = 'you@example.com';
```
Reload the site. A "Personal" calendar is created, and you can import more under **Settings → Import .ics**. From then on, approve other people under **Settings → People**.

### Access
It's one shared calendar (e.g. a household). `picalendar.users` controls who gets in:

| | Pending (new sign-in) | `is_approved` | `is_admin` |
|---|---|---|---|
| See calendars and events, ask the assistant questions | – | ✅ | ✅ |
| Create, edit, delete and complete events, notes, import `.ics` | – | – | ✅ |
| Manage calendars, Pi displays and people | – | – | ✅ |

Anyone in your shared Supabase project's `auth.users` who signs in with Discord appears under **People** as pending, and can't see anything until approved. There's always at least one admin: the database refuses to remove the last one.

Local dev: copy `.env.example` to `.env.local`, run `npm install`, then `npm run dev`. Tests: `npm test`.

**PWA:** on a phone, open the site and use "Add to Home Screen" (iOS Safari) or "Install app" (Android Chrome).

### 3. Pi Zero W (`pi/`)
1. Flash **Raspberry Pi OS Lite (32-bit, Bookworm)** with Raspberry Pi Imager. Set Wi-Fi, a user, and SSH there.
2. On the Pi:
   ```bash
   sudo apt-get install -y git && git clone <this repo> && cd Pi-Calendar
   ```
   ```bash
   sudo ./pi/setup/install.sh
   ```
   ```bash
   sudo nano /etc/picalendar.env
   ```
   Set `PICAL_SUPABASE_URL`, `PICAL_SUPABASE_KEY` (the publishable key), and `PICAL_WEB_URL`, then run `sudo systemctl restart picalendar`.
3. The screen shows a 6-character code. On the website, go to **Settings → Pi displays** and enter it.
4. Optional, after pairing: make the SD card read-only with `sudo ./pi/setup/install.sh --read-only`, then reboot.

The installer uses apt packages only, so nothing compiles on the Zero W. It disables unused services and runs the app as a hardened systemd service that draws straight to the display (SDL KMS/DRM, no X server or browser).

Preview without a Pi:
```bash
cd pi && pip install -r requirements.txt && SDL_VIDEODRIVER=dummy python3 tools/render_preview.py preview.png 800x480 lanes
```
Tests: `cd pi && python3 -m unittest discover -s tests -t .`

---

## Security model
- RLS on every table: reads require `is_approved` (or admin), writes require `is_admin`. The check is a tiny cached lookup in `picalendar.users`.
- People can see only their own `users` row (to learn their status). Only admins can approve users or grant admin, and nobody can approve themselves.
- Website access requires a Discord identity plus approval.
- Pi devices generate their own secret and send only its SHA-256 hash when pairing. Clients can never read `secret_hash`, and the Pi feed is read-only.
- The service-role key is used only server-side for pairing and the cron job.
