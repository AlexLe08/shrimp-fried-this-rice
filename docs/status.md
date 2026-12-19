# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-19 by claude
- Issue: none (roadmap Next up item 5, P9 of
  `docs/plans/dashboard-pages-to-app.md`)
- Branch: `claude/feat-app-bridge-regenerate-remove`: regenerating a
  bridge's config and removing a bridge move to `/app` pages. Bot side:
  `GET`/`POST /api/servers/<id>/minecraft/bridges/<bridgeId>/regenerate`
  (a one-time token, then the config shown once and any old webhook
  Discord kept; a refusal carries a new token, its channel named from the
  cache) and `POST …/remove`; the bot's two pages and four form routes
  deleted, their tests moved to the API. Page side: `RegeneratePage.tsx`,
  `RemoveBridgePage.tsx`, `UndeletedWebhooks.tsx` and `bridgeConfig.ts`,
  routed under the bridge's path; the Minecraft list links them in
  `/app`. README, roadmap and plan updated. `scripts/check.sh` passes;
  reviewed, its findings fixed (the plan's size note, this file). PR
  open; next: the owner tries it on the development hostname and merges.
- Done: P8 (#242) is merged.
- Next: after P9, P10 (the cleanup: `pages.ts` but its message page,
  the form CSRF middleware narrowed to `/logout`, the `/servers/:guildId/*`
  guard, the per-page CSP code, `collectionSettings`). Track C's C-later
  (an event cover image, the Create event form pre-filled) is still
  open. The owner still tries maintenance events, the buttons and
  Automatic live, and F2 waits on the follow-ups section being tried
  live.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
