# Pi Calendar

Three parts:

| Part | Folder | Runs on | What it does |
|---|---|---|---|
| **API** | `api/` | Supabase (Postgres, Edge Functions, Realtime, pg_cron) | Polls Google Calendar every 10 minutes, mirrors calendars and events into Postgres, and pushes changes over websockets |
| **Website + PWA** | `web/` | Vercel (Next.js 16) | Google-Calendar-style app: 1 day, 3 days, 1 week, and 1 month views with prev/next, Today, jump-to-date, swipe and keyboard navigation; create/edit/delete events; **mark events complete**; private notes; an **AI assistant** (OpenAI) that checks whether you're busy and adds events to a calendar you pick; choose which calendars show on the web and on the Pi; pair Pi displays |
| **Pi OS** | `pi/` | Raspberry Pi Zero W (ARMv6, 512 MB) | Read-only 2-day kiosk display (today + tomorrow). Events are grouped by calendar (one lane per calendar inside each day, overlapping events side by side), with all-day events, a now line, "Now / Next", and extra info: location, video-call marker, completion ✓, notes |

```
Google Calendar ──(poll every 10 min, syncToken)──► sync-calendars edge fn ──► Postgres (UTC)
                                                                                   │
                  ┌──────────── postgres_changes (RLS) ◄──────────────────────────┤
  Web / PWA ◄─────┘                                                                │ triggers
  Web writes ──► Google API ──► upsert row ───────────────────────────────────────┤
                                                                                   ▼
  Pi Zero W ◄── broadcast "changed" ping (websocket) ── realtime.send()  ──► refetch device-feed (HTTPS)
```

**Time handling:** every instant is stored as `timestamptz` (UTC). Browsers convert to the viewer's local zone. The Pi converts to the zone set for that device on the website (it defaults to the browser zone used for pairing). All-day events aren't instants, so they also carry `start_date`/`end_date` (end exclusive) and are never shifted by a timezone.

**No change, no traffic:** sync compares Google etags and writes only rows that changed. Sync bookkeeping (sync tokens, timestamps) never pings devices, so the Pi's socket stays quiet until something actually changes.

---

## Setup

### 1. Google Cloud
1. Create a project, enable the **Google Calendar API**.
2. OAuth consent screen: add the scope `https://www.googleapis.com/auth/calendar`.
3. Create an **OAuth client (Web)**. Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`.

### 2. Supabase (`api/`)
```bash
cd api
```
```bash
supabase link --project-ref <project-ref>
```
```bash
supabase db push
```
```bash
supabase secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... SYNC_SECRET=<long random string>
```
```bash
supabase functions deploy sync-calendars device-pair device-feed
```

Then in the dashboard:
- **Auth → Providers → Google**: enable it with the same client ID and secret.
- **Auth → URL configuration**: set Site URL to your Vercel URL and add `https://<your-app>.vercel.app/auth/callback` (plus `http://localhost:3000/auth/callback` for dev) to the redirect URLs.
- **SQL editor**: store the two secrets the 10-minute cron job uses:
  ```sql
  select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
  select vault.create_secret('<same SYNC_SECRET>', 'sync_secret');
  ```
- **Realtime settings**: leave "allow public channels" on (the Pi listens on an unguessable public topic that only carries "changed" pings, never data).

### 3. Website (`web/`) on Vercel
Import the repo in Vercel with **root directory `web`** and set the variables from `web/.env.example`:

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public |
| `SUPABASE_SECRET_KEY` | server only (service role) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | used to refresh Google tokens for writes |
| `SYNC_SECRET` | same value as the edge function secret |
| `OPENAI_API_KEY` | AI assistant |
| `OPENAI_MODEL` | optional, defaults to `gpt-5` |

Local dev: copy `.env.example` to `.env.local`, then `npm install` and `npm run dev`. Tests: `npm test`.

**PWA:** open the site on a phone and use "Add to Home Screen" (iOS Safari) or "Install app" (Android Chrome).

### 4. Pi Zero W (`pi/`)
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
   Set `PICAL_SUPABASE_URL`, `PICAL_SUPABASE_KEY` (publishable key), and `PICAL_WEB_URL`, then `sudo systemctl restart picalendar`.
3. The screen shows a 6-character code. On the website, open **Calendars & devices → Pi displays** and enter it.
4. Optional, after pairing: make the SD card read-only so power cuts can't corrupt it: `sudo ./pi/setup/install.sh --read-only` and reboot.

The installer uses apt packages only (`python3-pygame`, `python3-requests`, `python3-websocket`), so nothing compiles on the Zero W. It disables Bluetooth and other unused services, hides boot text, and runs the app as a hardened systemd service drawing straight to the display via SDL KMS/DRM (no X server or browser).

Preview the display without a Pi:
```bash
cd pi && pip install -r requirements.txt && SDL_VIDEODRIVER=dummy python3 tools/render_preview.py preview.png 800x480 lanes
```
Run tests: `cd pi && python3 -m unittest discover -s tests -t .`

Set `PICAL_GROUP_MODE=merged` for Google-style layout (overlaps side by side, no per-calendar lanes).

---

## Security model
- Google refresh tokens live in `google_accounts`, which has RLS with no policies, so only server code can read it.
- Clients can update only preference columns (column-level grants): calendar visibility, names, order; event `completed_at` and `notes`; device settings.
- Pi devices make their own random secret and send only its SHA-256 hash when pairing. The website binds the pairing code to your account. After that the Pi authenticates with the secret, and its feed is read-only.
- The cron job calls `sync-calendars` with a shared secret kept in Vault.
