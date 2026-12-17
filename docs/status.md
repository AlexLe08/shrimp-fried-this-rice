# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-17 by claude
- Issue: none
- Branch: `claude/feat-app-account-previews`: P4b of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  My Minecraft accounts' picture previews, `_headers`' image entry for
  that page, and `vite preview` sending `_headers`' headers. Committed;
  the reviewer passed it (its fixes made); PR open. Also open: #236, `cleanup-merged.sh`
  stopping a development hostname.
- Done: P3 is merged (#234): a server's reminders in `/app`, and the
  home page's server names as text.
- Next: the owner tries P4a on the development hostname and merges it;
  then P4b, the pictures' previews. Track C's C-later (an event cover image, the
  Create event form pre-filled) is still open. The owner still tries
  maintenance events, the buttons and Automatic live, and F2 waits on
  the follow-ups section being tried live.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
