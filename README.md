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

In another terminal, run `npm run fixture`. Then run `npm run check` to make one GET and print the stored check as JSON. The CLI records the start time, latency in milliseconds to response headers or failure, HTTP status or request error, and whether the response was 2xx. It leaves redirects unfollowed and times out after five seconds.

To change the target, set `MONITOR_URL` in `.env` to a trusted HTTP(S) URL and rerun `npm run db:seed`. The previous target is paused under a history name. Selecting it again reactivates its own history. Reseeding the current URL preserves its schedule and pause state.

Run `npm run worker` to check enabled monitors every 60 seconds. The worker stores the next due time in PostgreSQL and checks an overdue monitor once when it restarts. Stop the worker with Ctrl+C.

Run `npm run dev` and open [the local dashboard](http://127.0.0.1:3000). It refreshes every 15 seconds and shows **Unknown** until the first check. Use **Pause** or **Resume** to control scheduled checks. An in-progress check can finish before the pause takes effect. An overdue monitor is eligible as soon as it resumes. You can still run an on-demand check with `npm run check`.

Open [the demo preview](http://127.0.0.1:3000/demo) to see the read-only sample dashboard.

## Incidents and alerts

Each scheduled or on-demand check uses the monitor's stored check history. Three consecutive failures open an incident, and the first subsequent success resolves it. PostgreSQL stores the transition in the same transaction as the check result.

To deliver incident emails, set `ALERT_SMTP_URL`, `ALERT_EMAIL_FROM`, and `ALERT_EMAIL_TO` in `.env` and restart the worker. Use `smtp://` for STARTTLS or `smtps://` for implicit TLS. Percent-encode special characters in any SMTP credentials included in the URL. Leave all three settings blank to queue alerts locally. The worker sends pending alerts after configuration and retries failures from 30 seconds up to one hour. Retries reuse the message ID. SMTP may deliver a duplicate if acceptance occurred just before a lost response or worker crash.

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
