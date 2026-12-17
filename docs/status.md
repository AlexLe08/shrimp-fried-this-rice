# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-17 by claude
- Issue: none
- Branch: `claude/feat-app-landing-and-server-list`: P2 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  `/app`'s home page (Login, the server list, Log out) from a new
  `GET /api/servers`, the bare address redirecting to `/app/`, and
  Hono's home page and `/servers` gone. Bot side and the site's
  page and its links, and the docs (README, the runbook's Redirect
  Rule steps, roadmap) committed; the reviewer passed it (nits fixed).
  PR open (see the PR list).
- Done: P1 is merged (#228 P1a, #229 P1b, #230 P1c, #232 the CSS split
  by layer), every `/app` page on the style system.
- Next: the owner tries P2 on the development hostname and merges it;
  after its deploy, the owner adds the Redirect Rule
  (`ORACLE_CLOUD_DEPLOYMENT.md`, section 14).
  Then P3, reminders. Track C's C-later (an event cover image, the
  Create event form pre-filled) is still open. The owner still tries
  maintenance events, the buttons and Automatic live, and F2 waits on
  the follow-ups section being tried live.
- Open questions: whether the
  preview should apply `_headers`' policy (P4's per-path image entry
  can't be tried there otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
