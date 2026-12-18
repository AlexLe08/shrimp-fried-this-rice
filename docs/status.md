# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-17 by claude
- Issue: none
- Branch: `claude/feat-app-minecraft-list`: P5 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  a server's Minecraft servers in `/app` (`GET /api/servers/<id>/minecraft`
  and `/app/servers/<id>/minecraft`), the Hono page gone, and the bot's
  remaining Minecraft pages linking back to `/app`'s. Committed; the
  reviewer passed it (nits only, in the PR body); PR open.
- Done: P4 is merged (P4a #235, P4b #237): My Minecraft accounts in
  `/app`, with its previews.
- Next: the owner tries P5 on the development hostname and merges it;
  then P6, pairing. Track C's C-later (an event cover image, the
  Create event form pre-filled) is still open. The owner still tries
  maintenance events, the buttons and Automatic live, and F2 waits on
  the follow-ups section being tried live.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
