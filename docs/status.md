# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-19 by claude
- Issue: none (P10, the last of `docs/plans/dashboard-pages-to-app.md`;
  roadmap Next up item 5 until this PR, which moves it to Done)
- Branch: `claude/refactor-dashboard-cleanup`: the cleanup after every
  dashboard page moved to `/app`. `pages.ts` is the message page alone;
  the CSP is one fixed policy (no per-route `img-src`); Hono's `csrf` on
  `/logout` alone; the `/servers/:guildId/*` guard gone (old addresses get
  Hono's plain 404); guards and account rate limits answer only in JSON;
  `collectionSettings` dropped from `GET /api/servers/<id>`. Tests,
  AGENTS.md, README, plan and roadmap updated. `scripts/check.sh` passes.
  Reviewed (passed; two nits fixed). PR open; next: the owner merges.
- Done: P9 (#243) is merged, and with it every page.
- Next: after P10, roadmap Next up's items 1 to 4 (mostly the owner
  trying things live, F2 and Track C's C-later), then attachments on
  reminders; client-side navigation in `/app` (Later) is no longer
  waiting on P10.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
