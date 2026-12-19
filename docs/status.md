# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-19 by claude
- Issue: none (roadmap Next up item 5, P8 of
  `docs/plans/dashboard-pages-to-app.md`)
- Branch: `claude/feat-app-bridge-players`: players' pictures and
  members' links move onto the bridge's `/app` page. Bot side done:
  `GET /api/servers/<id>/minecraft/bridges/<bridgeId>/players` (links
  named through `core/memberNames.ts`, leavers by the username Get User
  gives, no user ID), `POST …/pictures`
  and `POST …/links/remove`, answering the players afresh; the bot's
  page and its two form routes deleted, their tests moved to the API.
  Page side done: `web/src/BridgePlayersSection.tsx` (and `bridgePlayers.ts`)
  under the settings on `BridgeSettingsPage`, the Minecraft list's link
  merged into "Change its settings". README, roadmap and plan updated.
  Reviewed; the findings fixed (leavers named by
  username, README's structure). PR open; next: the owner tries it
  on the development hostname and merges.
- Done: P7 (#241) is merged.
- Next: after P8, P9 (regenerate and remove as `/app` pages). Track C's C-later
  (an event cover image, the Create event form pre-filled) is still
  open. The owner still tries maintenance events, the buttons and
  Automatic live, and F2 waits on the follow-ups section being tried
  live.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
