# 🌱 Plant Alert

A phone-friendly web app (PWA) that watches the weather forecast and sends a push
notification when it's time to plant. Example rule: *sunflowers: overnight low ≥ 50°F
for 5 days in a row*. Works on iPhone with no Mac and no Apple Developer account.

```
iPhone PWA ──► Cloudflare Worker ──► Open-Meteo (forecast + soil temp, free)
                 │  KV: profiles
                 └─ hourly cron → at 8am local, evaluate rules → Web Push
```

- `src/rules.js` – pure rule engine (tested)
- `src/weather.js` – Open-Meteo client (°F, includes soil temperature)
- `src/worker.js` – API (`/api/*`), daily cron, Web Push. VAPID keys are generated on first
  run and stored in KV, so there are no secrets to manage.
- `public/` – the installable app

## Deploy (free, ~10 minutes, no local tooling)

1. Create a free [Cloudflare](https://dash.cloudflare.com) account.
2. Create an API token: *My Profile → API Tokens → Create Token → "Edit Cloudflare Workers"
   template*. Copy your **Account ID** from the Workers & Pages overview page.
3. In this GitHub repo: *Settings → Secrets and variables → Actions* and add
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. *Actions → "test & deploy" → Run workflow*. The first deploy creates the KV namespace.
5. Your app is at `https://plant-alert.<your-subdomain>.workers.dev`.

(Or from any computer with Node: `npm ci && npx wrangler login && npx wrangler deploy`.)

## Install on iPhone

1. Open the URL in **Safari** (must be Safari, iOS 16.4+).
2. Share → **Add to Home Screen**, then open it from the new icon.
3. Set your location, add plants, tap **Turn on alerts**, allow notifications.
   A test notification should arrive immediately.

## Notes

- Alerts: one "plant now" when a rule is first satisfied (with a cold-snap warning if a
  cold night is forecast within 5 days), and one "almost time" heads-up 3 days out.
  After a cold snap breaks the streak, it re-arms.
- Soil temperature is the 6 cm daily average from Open-Meteo; it's a model estimate.
- The app's identity is a random secret stored on the device (no login). Clearing Safari
  data for the app means starting over. The URL is public, so anyone could create a
  profile; the free tier will simply cap it. Add an access code if that ever matters.
- Cron runs hourly and only alerts users whose local time is 8am (`ALERT_HOUR` in `worker.js`).

## Develop

```
npm install
npm test            # rule engine + alert logic
npx wrangler dev    # http://localhost:8787 (local KV)
```
