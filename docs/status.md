# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-18 by claude
- Issue: none (roadmap Next up item 5, P6 of
  `docs/plans/dashboard-pages-to-app.md`)
- Branch: `claude/feat-app-pairing`: pairing moves to
  `/app/servers/<id>/minecraft/new`: the bot's JSON routes (a one-time
  token, the config only in the POST's answer), the React page
  (`web/src/PairingPage.tsx`, `pairing.ts`, `CopyText` in `ui.tsx`), the
  Minecraft list's link, README, roadmap and plan. Reviewed (doc
  findings fixed); PR #240 open. Next: the owner tries it on the
  development hostname and merges.
- Done: the dashboard's reads fix (#239) is merged.
- Next: after P6, P7 (a bridge's settings). Track C's C-later
  (an event cover image, the Create event form pre-filled) is still
  open. The owner still tries maintenance events, the buttons and
  Automatic live, and F2 waits on the follow-ups section being tried
  live.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
