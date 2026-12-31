# IncidentHub working rules

For phase requests, follow INCIDENTHUB.md. Start with the first unchecked phase. A delegated worker follows only its assigned scope.

Minimize total tokens per passing phase. Use targeted searches and scripts. Limit logs to relevant errors. Avoid repeating plans, file contents or passing checks. Keep the parent model stable during implementation and debugging.

Use only models within the user's approved budget. No premium API calls without approval.

Give each subagent only its goal, file boundaries, interface and acceptance test. Share no secrets or full history. Do not allow nested delegation. Request a brief result. Mention any subagent used in the phase report.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Agent routing
Safety (all agents): never hardcode or print secrets; validate external input; ask before adding dependencies, deleting data, running migrations or deploying.

For small, low-risk tasks and version control the main agent works alone and runs the required checks.

For all other tasks, the main agent only orchestrates. Run one subagent at a time. Coordinate the required checks and confirm that the result meets the acceptance criteria.
- Assign all research to `researcher`, all writing to `writer`, and all review to `reviewer`. When a task needs all three, run them in that order.
- Login, payments, user data or infrastructure always get `reviewer`.
- If the reviewer reports failures, send the findings to `writer` for one correction round and then back to `reviewer`. Report any remaining issues after the second review.
- Report briefly.
