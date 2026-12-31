# Deployment

## Public portfolio demo

Use Node.js 24.11 or later. Run from the repository root.

```sh
npm ci
npm run build:demo
```

The public site's entry point is `demo/out/index.html`. Use `demo/out` as the publish directory on a static host serving at the root of a domain or subdomain. Serve its contents as static files. The export needs no database, SMTP settings, Node.js server, or deployment secrets. It uses only bundled sample data. [Next.js static export documentation](https://nextjs.org/docs/app/guides/static-exports)

To preview the export on your machine with Python installed, run `python -m http.server 4173 --bind 127.0.0.1 --directory demo/out` and open `http://127.0.0.1:4173`. The CI workflow builds and tests the export without uploading or deploying it.

## Private monitoring instance

On the monitoring host, use the [local setup guide](../README.md#local-setup) to configure PostgreSQL and a trusted target. Use private database credentials and keep `.env` on that host. Give the worker access to the configured monitor targets and, when enabled, the configured SMTP server.

Configure private HTTP Basic credentials on the dashboard host. Use `DASHBOARD_TOKEN` for the default tenant and `DASHBOARD_TENANTS` for additional tenants. The worker checks monitors for every tenant and uses the platform-wide alert recipient. See the [local setup guide](../README.md#local-setup). Keep the dashboard bound to loopback and use an encrypted SSH tunnel for remote access because Basic authentication does not encrypt credentials. See [RFC 7617](https://www.rfc-editor.org/rfc/rfc7617).

Set `MONITOR_ALLOWED_ORIGINS` on the dashboard host to enable registration for trusted HTTP(S) origins. List each origin with its scheme, host, and port for exact matching. Trust every listed origin's DNS and service to be reachable by the worker. Removing an origin disables future registrations for it. Pause its saved monitors in the dashboard to stop scheduled checks.

Build the private dashboard with `npm run build`. Run `npm run start` and `npm run worker` as separate long-running processes under your process supervisor. The dashboard listens on `127.0.0.1:3000`. Use it directly on the host or reach it through an authenticated SSH tunnel, for example `ssh -N -L 3000:127.0.0.1:3000 user@monitoring-host`, then open `http://127.0.0.1:3000` on your machine. Keep PostgreSQL on loopback or a private network as appropriate. For upgrades, generate the client, apply migrations with `npm run db:migrate`, rebuild, and restart both processes.
