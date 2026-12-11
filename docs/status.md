# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-11 by claude
- Issue: none
- Branch: `claude/refactor-shared-discord-values`, PR 1 of the refactor
  after automations (the owner, 2026-12-11): shared Discord values in
  `core/discord.ts` (`isSnowflake`, `isAbove`, `highestFirst`,
  `DISCORD_MESSAGE_LIMIT` in the spec) and `minutesWaitedBefore`.
  Finished; the PR waits on review.
- Done: #178, the last change on `main`.
- Next: the rest of the series the owner approved, each its own PR:
  2, one request-body reader (`fieldsOf`) for the dashboard's JSON
  APIs; 3, channel choices for any feature out of
  `settings/noticesChannel.ts` into `core/`; 4, one request helper and
  shared choice types in `web/`; 5, the automations routes out of
  `dashboard/app.ts`. Then three settings moved onto the server
  settings page (the owner, 2026-12-11): who sees usernames on the
  collections page, `/recruit config`'s channel and role, and
  `/reminder master`.
- Open questions: none.
