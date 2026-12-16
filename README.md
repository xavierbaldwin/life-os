# Life OS

A personal "where does my time go" tracker. Every minute of the day lands in a category — Sleep (from WHOOP), your tagged places (Home, Work, Gym, Social, Food & drink, or your own), Driving, Walking, Unlabelled stops, or No data — built automatically from your iPhone's GPS trail and your WHOOP. WHOOP recovery, HRV, sleep and strain have their own Body view.

It's one Next.js app plus Postgres, hosted on Railway (about US$5/month).

```
iPhone (Overland) ──GPS batches──▶ /api/overland ─┐
WHOOP ──webhooks + hourly pull──▶ /api/whoop/*   ├──▶ Postgres ──▶ Viewer (Day / Trends / Settings)
Claude ──"where did my week go?"──▶ /api/mcp/<secret>┘               ▲
Google Timeline export (one-time) ──▶ Settings upload ──────────────┘
```

## Deploy (about 45 minutes, once)

### 1. Accounts
- **GitHub**: create a private repo called `life-os`, then push this folder:
  ```bash
  cd life-os
  git init && git add . && git commit -m "Life OS v1"
  git branch -M main
  git remote add origin https://github.com/<you>/life-os.git
  git push -u origin main
  ```
- **Railway** (railway.com): sign in with GitHub and choose the Hobby plan.
- **WHOOP developer app** (developer-dashboard.whoop.com): create a team and an app.
  - Scopes: `read:recovery read:cycles read:sleep read:workout read:profile read:body_measurement offline`
  - Copy the Client ID and Client Secret.
- **iPhone**: install **Overland GPS Tracker** from the App Store.

### 2. Railway
1. **New Project → Deploy from GitHub repo → life-os**
2. In the same project: **+ New → Database → PostgreSQL**
3. On the app service: **Settings → Networking → Generate Domain**. Copy the URL.
4. On the app service: **Variables**. Generate the secrets on your computer with `npm run secrets`, or use any long random strings.

| Variable | Value |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (Railway reference) |
| `APP_URL` | `https://<your-domain>.up.railway.app` (no trailing slash) |
| `APP_PASSWORD` | your viewer password |
| `SESSION_SECRET` | random |
| `INGEST_TOKEN` | random (Overland token) |
| `MCP_SECRET` | random (part of the Claude connector URL; keep it private) |
| `WHOOP_CLIENT_ID` / `WHOOP_CLIENT_SECRET` | from the WHOOP dashboard |
| `TZ_LOCAL` | `America/Toronto` |

Tables are created automatically on first boot. Open the URL and sign in.

### 3. Wire up the sources (in the app: **Settings**)
1. **WHOOP**: paste the Redirect URL and the Webhook URL (choose model **v2**) from Settings into your WHOOP app, then click **Connect WHOOP**. It backfills the last 90 days.
2. **Overland**: open Settings **on your iPhone** and tap **Set up Overland**. In iOS, set Location to **Always** and turn on **Motion & Fitness**.
   - Recommended Overland settings: Desired Accuracy 10 m · Points per Batch 200 · Pause Updates off · Resume with Geofence 100 m · Significant Location off.
3. **Claude**: Customize → Connectors → **Add custom connector**. Name it `Life OS` and paste the MCP URL from Settings. No OAuth is needed.
4. **Places**: click the map to drop pins for Home and Work, plus any others (gym, parents'). This is what turns raw GPS into time at home and time at work.
5. **History (optional)**: export it from Google Maps (profile picture → Settings → Personal content → Export Timeline data) and upload it on Settings. If you haven't tagged Home and Work yet, the import tags them from Google's own labels.

## Using it
- **Day**: a 24-hour bar of what you did, a ranked list of hours per category, the map, and a timeline. Untagged stops have a **Tag** button.
- **Time**: your average day over 7/14/30/90 days (weekdays or weekends only if you like), a day-by-day grid of 24-hour bars, hours per day, top places, and untagged spots worth tagging. Click a category to focus it everywhere. Averages only count days with 6h+ of data.
- **Body**: WHOOP recovery, HRV, resting HR, sleep, sleep performance, strain.
- **Places**: tag places by clicking the map or "Tag where I am"; add, rename and recolour categories.
- **Claude**: "where did my time go this week?", "how many hours did I work vs sleep?", "tag where I am as Gym".

## How the categories work
`src/lib/classify.ts` turns GPS points into segments, then lays WHOOP sleeps (naps included) on top:
- **Sleep**: any time WHOOP says you were asleep, whatever the GPS says.
- **A tagged place** (its category): inside the place's radius, including walking around inside it.
- **Driving**: iOS motion says driving, or speed is at least 25 km/h.
- **Walking**: iOS motion says walking, running or cycling, or speed is about 3–25 km/h outside a place.
- **Unlabelled**: stationary somewhere you haven't tagged. Stops of 10+ minutes get a name from OpenStreetMap.
- **No data**: the tracker was silent and you moved in between, or before tracking started.

Short blips are absorbed into their neighbours, so a red light doesn't count as a stop. Past days are computed once and cached; tagging a place or changing a category recalculates them. Tests: `npm test`.

## Project map
```
src/lib/
  classify.ts         GPS → labelled segments + WHOOP sleep overlay (pure, unit-tested)
  categories.ts       categories and places
  timeuse.ts          time-by-category over a range, place suggestions, WHOOP trends
  whoop.ts            OAuth, token refresh, v2 sync, webhook signature check
  overland.ts         Overland batch ingest
  timeline-import.ts  Google Timeline (iOS / Android / old Takeout) import
  mcp.ts              Claude connector (MCP over HTTP): time, day, body, places
  day.ts              one day's payload for the viewer and Claude
  schema.ts           all tables (idempotent, runs on boot)
src/app/api/          route handlers
src/components/       DayView, TimeView, BodyView, PlacesView, SettingsView, TagDialog, MapView, Ribbon, charts
```

## Security notes
- Viewer pages and data APIs require the password session.
- Overland needs `INGEST_TOKEN`, and WHOOP webhooks are HMAC-verified.
- The Claude connector is protected by the secret in its URL. If the URL leaks, change `MCP_SECRET` and re-add the connector.

## Costs
- Railway Hobby: US$5/month, which includes $5 of usage. This app and Postgres normally fit inside that.
- Map tiles (CARTO) and place names (OpenStreetMap Nominatim) are free at personal volume.

## Local development
```bash
cp .env.example .env.local   # fill in values; DATABASE_URL to a local Postgres
npm install
npm run dev
```

## Apprenticeship hours (Hours tab)

IBEW 353 / EATA ICI hours, moved in from the Apprenticeship Hours Tracker sheet and the 1st Year Countdown page.

- **Logged** = monthly history (orientation through Nov 2026) + actual hours per Mon–Fri week.
- Weeks without an actual count at the standard schedule (7.5 hrs a workday, clocked live across the 7:00–2:45 shift), skipping weekends, Ontario ICI stat holidays (generated, moved off weekends) and your own days off.
- Projects every term to the 309A C of Q exam (1,800 then 5 × 1,650), with trade school Levels 1–4 placed after each term unless booked dates are set.
- Log card for the current work-month (starts the Sunday before the 1st; send on the 1st, last day the 10th).
- "On site" column = GPS time at Work-tagged places per week (since tracking started), as a cross-check.
- Claude connector tools: `get_hours`, `log_hours` (set or add hours for a week), `day_off`, `set_school`.
- Logic lives in `src/lib/apprentice-core.ts` (pure, shared by server, connector and browser; tested in `tests/apprentice.test.ts`).
