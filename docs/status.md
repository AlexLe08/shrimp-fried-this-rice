# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-17 by claude
- Issue: none
- Branch: `claude/feat-app-reminders-page`: P3 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  a server's reminders, read-only, in `/app` from a new
  `GET /api/servers/:guildId/reminders`, and Hono's `/servers/:guildId`
  gone. Bot side, the page, and the docs (README, plan, roadmap)
  committed; the reviewer passed it (README fixes made); PR open. Also,
  the owner's ask: the home page's server name is plain text, each page
  a link named for it (Reminders first for an admin).
- Done: P2 is merged (#233): `/app`'s home page and the bare address
  redirecting there; the owner tried `/app/`, signing in, the server
  list and Log out on production. The Redirect Rule
  (`ORACLE_CLOUD_DEPLOYMENT.md`, section 14) is the owner's, if not added yet.
- Next: the owner tries P3 on the development hostname and merges it;
  then P4, My Minecraft accounts. Track C's C-later (an event cover image, the
  Create event form pre-filled) is still open. The owner still tries
  maintenance events, the buttons and Automatic live, and F2 waits on
  the follow-ups section being tried live.
- Open questions: whether the
  preview should apply `_headers`' policy (P4's per-path image entry
  can't be tried there otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
