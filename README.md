<img src="assets/icon.svg" width="64" height="64" alt="">

# IncidentHub

IncidentHub monitors trusted HTTP targets, tracks incidents, and sends recovery and outage emails. The portfolio demo uses bundled sample data and has a separate static export.

## Local setup

Install Node.js 24.11+ and Docker Compose. Create a local environment file with `cp .env.example .env` on macOS or Linux, or `Copy-Item .env.example .env` in PowerShell.

```sh
npm ci
docker compose up -d --wait
npm run db:generate
npm run db:migrate
npm run db:seed
```

In another terminal, run `npm run fixture`. Then run `npm run check` to make one GET and print the stored check as JSON. The CLI records the start time, latency in milliseconds to response headers or failure, HTTP status or request error, and whether the response was 2xx. It leaves redirects unfollowed and uses the monitor's configured timeout.

To change the default target, set `MONITOR_URL` in `.env` to a trusted HTTP(S) URL and rerun `npm run db:seed`. The previous target is paused under a history name. Selecting it again reactivates its own history. Reseeding the current URL preserves its schedule and pause state.

Set any of these optional values in `.env` and rerun `npm run db:seed` to apply them to the selected target. Blank fields keep that target's existing values or use the defaults for a new target.

| Environment variable | Default | Allowed integers |
| --- | ---: | ---: |
| `MONITOR_INTERVAL_SECONDS` | 60 | 5–86400 |
| `MONITOR_TIMEOUT_MS` | 5000 | 100–10000 |
| `MONITOR_FAILURE_THRESHOLD` | 3 | 1–100 |

Run `npm run worker` to check enabled monitors at their configured intervals. The worker stores the next due time in PostgreSQL and checks an overdue monitor once when it restarts. A changed interval applies when the next scheduled check runs. Stop the worker with Ctrl+C.

Set `DASHBOARD_TOKEN` in `.env` to 32 securely generated random bytes encoded as 64 lowercase hexadecimal characters. Run `npm run dev` and open [the local dashboard](http://127.0.0.1:3000). In the browser sign-in prompt, enter `operator` as the username and the token as the password for the default tenant. Existing monitors and their history belong to the default tenant after migration. The seed and one-check CLI also use this tenant.

To add tenants, set the server-side `DASHBOARD_TENANTS` environment variable to a JSON object mapping tenant slugs to tokens. For example, use the shape `DASHBOARD_TENANTS='{"north-team":"<64 lowercase hex characters>"}'` in `.env`. Use a separate securely generated token for every tenant. A slug may contain up to 63 lowercase letters and digits separated by single hyphens. The slug `default` is reserved for `DASHBOARD_TOKEN`. Sign in as `operator@north-team` using that tenant's token. Restart the dashboard after changing either setting. Invalid or duplicate credential entries disable the private dashboard until corrected.

The dashboard refreshes every 15 seconds and shows **Unknown** until the first check. Use **Pause** or **Resume** to control scheduled checks. An in-progress check can finish before the pause takes effect. An overdue monitor is eligible as soon as it resumes. You can still run an on-demand check with `npm run check`.

To register monitors from the dashboard, set `MONITOR_ALLOWED_ORIGINS` in `.env` to a comma-separated list such as `http://127.0.0.1:3001,https://status.example.com` and restart the dashboard. List only origins you trust the worker to contact, including their DNS and any service behind them. Each entry consists of the HTTP(S) scheme, host, and optional port. A target URL may include a path and query. Its normalized scheme, host, and effective port must exactly match a listed origin. A missing or invalid list disables registration.

Open **Register monitor** and enter a name unique within your tenant, a target URL, and the settings from the table above. The first successful registration creates a newly configured tenant. The worker picks up the new monitor automatically. Use **Edit settings** to change its interval, timeout, or failure threshold while keeping the original name, URL, and history. Use the seed configuration for the `default` monitor and its archived history. The allowed origins apply when you register a target. Use **Pause** to stop scheduled checks of a saved monitor.

The summary counts enabled, current monitors. Paused and archived targets remain visible in the monitor table and incident history. The incident timeline shows 20 entries per page.

The local dashboard shows recorded downtime over the last 24 hours for each monitor. It counts time when at least one incident was open, including unresolved incidents up to the current time. A value of zero means no recorded incident overlapped the window.
The hourly chart shows affected monitors on a shared 0–60 minute scale. Each bar represents one hour of the rolling window.

Open [the demo preview](http://127.0.0.1:3000/demo) to see the read-only sample dashboard.

## Incidents and alerts

Each scheduled or on-demand check uses the monitor's stored check history. Consecutive failures open an incident when they reach that monitor's threshold, and the first subsequent success resolves it. PostgreSQL stores the transition in the same transaction as the check result.

To deliver incident emails, set `ALERT_SMTP_URL`, `ALERT_EMAIL_FROM`, and `ALERT_EMAIL_TO` in `.env` and restart the worker. The worker uses one platform-wide SMTP configuration and recipient for all tenants. Use `smtp://` for STARTTLS or `smtps://` for implicit TLS. Percent-encode special characters in any SMTP credentials included in the URL. Leave all three settings blank to queue alerts locally. The worker sends pending alerts after configuration and retries failures from 30 seconds up to one hour. Retries reuse the message ID. SMTP may deliver a duplicate if acceptance occurred just before a lost response or worker crash.

## Architecture

```mermaid
flowchart LR
    Operator["Local operator"] --> Dashboard["Next.js dashboard"]
    Dashboard --> Database[("PostgreSQL")]
    CLI["One-check CLI"] --> Targets["Trusted HTTP targets"]
    Worker["Monitoring and alert worker"] --> Targets
    CLI --> Database
    Worker --> Database
    Worker --> Mail["Configured SMTP server"]
    Fixtures["Bundled demo data"] --> Static["Static demo export"]
    Visitor["Public visitor"] --> Static
```

## Verification and deployment

With the migrated local database running, use `npm test` and `npm run typecheck`. To verify both dashboards and the write boundary, run `npm run build`, `npm run build:demo`, and `npm run test:demo`. CI runs the same checks against a clean PostgreSQL instance.

See the [deployment guide](docs/deployment.md) for private monitoring and static demo hosting.
