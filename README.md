# Pi Calendar

A self-contained calendar. There's no Google or other external calendar; you bring events in from `.ics` files. Three parts:

| Part | Folder | Runs on | What it does |
|---|---|---|---|
| **API** | `api/` | Your shared Supabase project (own `picalendar` schema + `picalendar-*` Edge Functions) | Stores everything in UTC with RLS access control, handles repeating events, `.ics` import and the OpenAI assistant, pushes changes over websockets, serves the Pi feed |
| **Website + PWA** | `web/` | Vercel (static Vite + React app) | Discord sign-in with admin approval (approved = view, admin = edit). 1 day / 3 days / 1 week / 1 month views with prev/next, Today, jump-to-date, swipe and keyboard navigation. Create, edit and delete events, including **repeating events** (edit or delete one occurrence or the whole series). **Mark complete**, notes, **Calendar columns:** in the 1 day and 3 day views (website) and on the Pi, each calendar gets its own column inside each day, and overlapping events in a calendar sit side by side. An event can belong to **several calendars**: tap more than one calendar chip in the event editor, or tell the assistant who it's for. The event then spans all of those calendars' columns, or shows in each one if they aren't next to each other. Its color comes from the main calendar, and small dots mark the others. Calendars marked **All columns** (Settings → Calendars), like the built-in **Everyone** calendar, stretch across every column for things the whole family is doing. On the website, clicking an empty spot in a column creates the event on that calendar.

**Where we are:** admins keep a list of locations under **Settings → Locations**, with one marked as the default (e.g. Home). Each can have an optional **address**, shown with a map link in the sidebar. **Each person (calendar) has their own location per day**; days without a pick use the default. Click a day's location chip (everyone is preselected) or a calendar's column name (just that person) to set one day or a whole trip. "That weekend (Fri–Sun)" fills a weekend in one click. When everyone's in the same place the day shows that place; when people are split up it shows **↔ Split**, and each column shows its person's location. The sidebar shows today's locations and upcoming trips; identical trips merge into one line, e.g. "Kathryn & Hunter · Aberdeen". The assistant can answer "where's Hunter Saturday?" or set "we're in Aberdeen Dec 11–13". The **Right now** card shows busy/free for each person.

**.ics import**, an **AI assistant** (OpenAI) that checks whether you're busy and adds events to a calendar you name. Manage calendars (name, color, order, show on web / Pi) and pair Pi displays |
| **Pi OS** | `pi/` | Raspberry Pi Zero W | Read-only 2-day kiosk display (today + tomorrow). Events are grouped by calendar (one lane per calendar inside each day, overlapping events side by side), with all-day events, a now line, "Now / Next", and extra info: location, link marker, completion ✓, notes |

```
 Web / PWA (Vite) ──► Supabase: tables (RLS) + picalendar-* Edge Functions ──► Postgres (UTC)
     ▲                                                                           │ triggers
     └──────────────── postgres_changes (RLS) ◄──────────────────────────────────┤
                                                                                 ▼
 Pi Zero W ◄── broadcast "changed" ping ── realtime.send() ; Pi then refetches picalendar-device-feed
```

**Time:** instants are `timestamptz` (UTC). Browsers show local time. Each Pi uses the zone set for it on the website. All-day events are stored as dates and never shift. Repeating events expand in the wall-clock time of their zone, so "9am every Monday" stays at 9am across DST changes.

**Repeating events** are stored as a series (RRULE) and expanded into individual rows from 2 years back to 2 years ahead. A daily `pg_cron` job (`api/cron.sql`) keeps that window rolling forward. Editing "this event" detaches one occurrence. Editing "all events" regenerates the series and keeps completion marks and notes on occurrences that keep the same time.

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
   - In **Authentication → URL Configuration**, add `https://<your-app>.vercel.app/**` and `http://localhost:5173/**` to **Redirect URLs**. Leave your Site URL as it is if other apps use it.
4. **Realtime:** make sure public channels are allowed (Realtime → Settings). Pi devices listen on an unguessable topic that only carries "changed" pings.
5. **Edge functions:**
   ```bash
   cd api
   ```
   ```bash
   npx supabase link --project-ref <project-ref>
   ```
   ```bash
   npx supabase secrets set OPENAI_API_KEY=sk-...
   ```
   ```bash
   npx supabase functions deploy picalendar-events picalendar-import picalendar-assistant picalendar-extend-series picalendar-device-pair picalendar-device-feed
   ```
   `config.toml` turns **Verify JWT** off for all of them, because each one checks its caller itself. Confirm that in the dashboard. You can set `OPENAI_MODEL` the same way; it defaults to `gpt-5`.
6. **Daily job:** open [`api/cron.sql`](api/cron.sql), replace `YOUR_PROJECT_REF`, and run it in the SQL editor. There's no secret to copy: the database made its own token in step 1.

### 2. Website (`web/`) on Vercel
Import the repo with **Root Directory `web`**. `vercel.json` sets the Vite build. Keep **"Include files outside the root directory"** on, because the app imports one shared file from `api/`. Only two variables, both public:

| Variable | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the anon or publishable key |

No secrets live on Vercel. The OpenAI key and everything server-side live in Supabase.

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

Local dev: copy `web/.env.example` to `web/.env.local`, run `npm install`, then `npm run dev`. Tests: `npm test` (web), and `npx deno test --config supabase/functions/deno.json supabase/functions/_shared/` (from `api/`).

**PWA:** on a phone, open the site and use "Add to Home Screen" (iOS Safari) or "Install app" (Android Chrome).

### 3. Pi Zero W (`pi/`): no keyboard needed
**Easiest: the SD card installer.** On the website, go to **Settings → Pi displays → Prepare an SD card** (use Chrome or Edge on a computer):
1. Flash **Raspberry Pi OS Lite (32-bit)** with Raspberry Pi Imager. Choose **No** when it offers OS customisation.
2. Re-insert the card. On the page, enter your Wi-Fi name and password, a display name and a time zone. SSH is optional.
3. Click **Choose SD card and write** and pick the **bootfs** drive. The page:
   - copies the Pi app and setup scripts onto the card,
   - adds a one-time first-boot hook (or cloud-init files on newer images),
   - pre-registers the display to your account, so there's no pairing code.
4. Put the card in the Pi and power on. The first start takes 10–20 minutes: it restarts once, joins Wi-Fi, installs packages, and restarts again. Then the calendar appears. The Wi-Fi password and device key are deleted from the card after setup.

If something goes wrong, plug in a keyboard (or enable SSH on the page) and run `journalctl -u picalendar-firstboot`.

**Manual install**, if you'd rather set it up yourself:
1. Flash Raspberry Pi OS Lite (32-bit) with Raspberry Pi Imager, setting Wi-Fi, a user and SSH there.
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

Optional, after setup: make the SD card read-only with `sudo ./pi/setup/install.sh --read-only`, then reboot.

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
