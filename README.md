# Life OS

A personal dashboard for your day: WHOOP recovery, sleep and strain; a full GPS trail labelled as home, work, driving, walking or elsewhere; and a food log with calories and macros that you fill in by texting Claude.

It's one Next.js app plus Postgres, hosted on Railway (about US$5/month).

```
iPhone (Overland) ──GPS batches──▶ /api/overland ─┐
WHOOP ──webhooks + hourly pull──▶ /api/whoop/*   ├──▶ Postgres ──▶ Viewer (Day / Trends / Settings)
Claude ──"had a burrito bowl"──▶ /api/mcp/<secret>┘                  ▲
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
Talk to Claude normally:
- "Had a large chicken burrito bowl and a Coke Zero"
- "2 eggs, 2 toast, black coffee at 6am"
- "Save my Tim's order as 'tims': large double-double + everything bagel, 620 cal, 14p 88c 24f"
- "Log tims"
- "That bowl was actually a regular, fix it"
- "How did my sleep line up with calories this week?" (uses `get_trends`)
- "Tag where I am as Gym" (uses `tag_place`)

The viewer refreshes Today every 2 minutes. ← and → switch days.

## How the activity labels work
`src/lib/classify.ts` turns GPS points into segments:
- **Home / Work**: inside a tagged place's radius, including walking around inside it.
- **Driving**: iOS motion says driving, or speed is at least 25 km/h.
- **Walking**: iOS motion says walking, running or cycling, or speed is about 3–25 km/h outside a place.
- **Elsewhere**: stationary anywhere else. Stops of 10+ minutes get a name from OpenStreetMap.
- **No data**: the tracker was silent and you moved in between.

Segments shorter than a few minutes are absorbed into their neighbours, so a red light doesn't count as a stop. Past days are computed once and cached. Tagging or removing a place recomputes them. Tests: `npm test`.

## Project map
```
src/lib/
  classify.ts         GPS → labelled segments (pure, unit-tested)
  whoop.ts            OAuth, token refresh, v2 sync, webhook signature check
  overland.ts         Overland batch ingest
  timeline-import.ts  Google Timeline (iOS / Android / old Takeout) import
  mcp.ts              Claude connector (MCP over HTTP): food + read tools
  day.ts / trends.ts  payloads for the viewer and Claude
  schema.ts           all tables (idempotent, runs on boot)
src/app/api/          route handlers
src/components/       DayView, TrendsView, SettingsView, MapView, Ribbon, charts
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
