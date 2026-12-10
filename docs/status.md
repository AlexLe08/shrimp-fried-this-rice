# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-automations-storage`: R2 of
  `docs/plans/role-automations.md` (decision 0028): `src/automations/spec.ts`
  (types and `parseSpec`) and `storage.ts`, migration 10 (the
  `automations` table, `json_valid` and a generated `trigger_kind`),
  tests, AGENTS.md's areas and README's tree. No behaviour change.
  Finished; the PR waits on review.
- Done: #170, the Server Members intent, the last change on `main`.
- Next: R3, the runner and member triggers: the runs and role holders'
  tables (a new migration), the member add, update and remove events,
  catch-up on startup, `wait`, `check` and `post`, the due check, the
  bot-caused marker, depth guard and rate cap; guildDelete and
  roleDelete for automations. From R2's review: a `post` fills its
  placeholders, then must still fit Discord's 2000 characters (cut, or
  pause); channels are resolved through the automation's own server
  (`guild.channels`, never `client.channels`), and R4 checks each
  channel and role belongs to the server; `pauseAutomation` and
  `pauseAutomationsUsingRole` tell the page's stream themselves once R4
  gives automations a topic (decision 0020), as the runner, not the
  API, calls them.
- Open questions: none.
