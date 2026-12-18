# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-18 by claude
- Issue: none (roadmap Next up item 5, P6 of
  `docs/plans/dashboard-pages-to-app.md`)
- Branch: `claude/feat-app-pairing`: pairing moves to
  `/app/servers/<id>/minecraft/new`. Done so far: the bot's side,
  `GET /api/servers/<id>/minecraft/new` (admin, `asksDiscord`: a one-time
  token and the member's channels) and `POST` (token used up first, the
  config only in its answer; a refusal comes with a new token and the
  choices afresh, naming a channel by id alone), the Hono page and its
  routes deleted, their tests moved to the JSON routes. Next: the React
  page, the Minecraft list's link, README, roadmap, reviewer, PR.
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
