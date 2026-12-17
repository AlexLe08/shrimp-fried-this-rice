# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-17 by claude
- Issue: none
- Branch: `claude/feat-app-minecraft-accounts`: P4a of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  My Minecraft accounts in `/app` (links, Unlink, Get a code, a linked
  name's picture chosen by name) from JSON routes under
  `/api/servers/:guildId/minecraft/accounts`, and the Hono page gone.
  P4b, next, adds the pictures' previews and `_headers`' image policy.
  Bot side, the page and the docs (README, plan, roadmap) committed;
  the reviewer passed it (two nits fixed); PR open.
- Done: P3 is merged (#234): a server's reminders in `/app`, and the
  home page's server names as text.
- Next: the owner tries P4a on the development hostname and merges it;
  then P4b, the pictures' previews. Track C's C-later (an event cover image, the
  Create event form pre-filled) is still open. The owner still tries
  maintenance events, the buttons and Automatic live, and F2 waits on
  the follow-ups section being tried live.
- Open questions: whether the
  preview should apply `_headers`' policy (P4's per-path image entry
  can't be tried there otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
