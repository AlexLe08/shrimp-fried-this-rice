# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-18 by claude
- Issue: none (roadmap Next up item 5, P7 of
  `docs/plans/dashboard-pages-to-app.md`)
- Branch: `claude/feat-app-bridge-settings`: a bridge's settings move to
  `/app/servers/<id>/minecraft/bridges/<bridgeId>`: the bot's JSON
  routes (`GET` the settings field by field, `POST …/settings`), the
  React page (`web/src/BridgeSettingsPage.tsx`, `bridgeSettings.ts`),
  the bot's page trimmed to players' pictures and links until P8, the
  Minecraft list's links, README, roadmap and plan. `scripts/check.sh`
  passes. Reviewed (nits fixed); PR #241 open. Next: the owner tries it
  on the development hostname and merges.
- Done: P6 (#240) is merged.
- Next: after P7, P8 (players' pictures and members' links on the
  bridge's `/app` page, deleting the bot's page). Track C's C-later
  (an event cover image, the Create event form pre-filled) is still
  open. The owner still tries maintenance events, the buttons and
  Automatic live, and F2 waits on the follow-ups section being tried
  live.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
