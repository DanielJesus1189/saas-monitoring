# IncidentHub

Strict TypeScript, PostgreSQL, Prisma, standalone Node.js worker. Add Next.js App Router and React in P4. One repo. Use trusted server-configured targets only. Disable redirects. Keep writes local until authenticated.

Implement one unchecked phase per run. Read relevant files only. Reuse existing tools. Skip unrelated refactors, future scaffolding and UI polish before P6. Run focused tests and typecheck. Check off only on success. Stop after one phase. Report result, verification and blockers in ≤50 words. Skip code dumps.

- [x] P1 — One check. Set up local Postgres, migration, Monitor and Check. Seed one trusted target. CLI runs one GET with 5s timeout. Persist time, latency, HTTP status or error and success (2xx). Test 200, 500 and timeout against a local fixture. Document run commands.
- [x] P2 — Scheduling. One worker checks enabled monitors every 60s. Persist next due time. Prevent overlapping runs per monitor. Test pause and restart with a fake clock.
- [x] P3 — Incidents. After three consecutive failures open one incident. Resolve on first success. Persist transitions atomically. Enforce one open incident per monitor in Postgres. Test fail/fail/pass, fail×4/pass and replay of the same check.
- [x] P4 — Local dashboard. Plain table with latest status, latency, last check, incident timeline and pause/resume. Poll every 15s. Show unknown before first check. Verify outage and recovery in browser.
- [x] P5 — Alerts. Email a configured recipient on open and resolution. Deduplicate by incident and event. Test retries with a fake sender.
- [x] P6 — Portfolio demo. Polish responsive UI. Add read-only public view using demo data, no target URLs or controls. Test anonymous writes are blocked. Add CI, setup guide, architecture diagram and deployment instructions. Stop before publishing.
- [x] P6.1 — Fix incident alert ordering during retries and isolate seed history by target. Verify both with regression tests.
- [x] P6.2 — Add bounded per-monitor settings, count only live monitors in the summary, and paginate incident history at 20 entries per page. Verify configuration, scheduling, thresholds, counts, and pagination.
- [x] P6.2.1 — Fetch each dashboard monitor's highest-id check with a typed, parameterized Prisma lateral join. With 6,000 checks across three monitors plus one unchecked monitor, the emitted SQL used `LIMIT $1` with `[1]` and returned four rows. `EXPLAIN ANALYZE` confirmed a backward scan on `Check_monitorId_id_idx` under the per-monitor limit. Regression coverage verifies latest checks, paused and archived monitors, unknown status, summary counts, and incident pagination. Both test suites, typecheck, and both builds passed.
- [x] P6.3 — Show recorded downtime per monitor over the last 24 hours on the local dashboard. Clip open and resolved incidents to the reporting window and count overlapping intervals once. Verify window boundaries, overlapping incidents, and dashboard rendering against PostgreSQL.
- [x] P6.4 — Chart recorded downtime by hour for affected monitors on the local dashboard. Use a shared 0–60 minute scale and include text summaries. Verify hourly buckets, window boundaries, and populated and empty chart states.
- [x] P7 — Require single-operator authentication for the private dashboard and scheduling actions. Keep the public demo readable without credentials and restrict scheduling changes to same-origin loopback requests. Verify missing and invalid credentials, public access, and authorized and rejected writes.
- [x] P8 — Let the local operator register named targets from trusted server-configured origins and edit bounded monitor settings while preserving history. Verify authorization, origin matching, settings changes, and the read-only public demo.
