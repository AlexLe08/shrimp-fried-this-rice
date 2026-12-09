# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-09 by claude
- Issue: none
- Branch: `claude/refactor-left-from-b8`: what #165 and #166 left out.
  `GuildCommandInteraction` declared once, in `core/types/command.ts`,
  not in five helpers files; `/collection needs` counting members rather
  than reading them; two moderator route tests that `servers.test.ts`'s
  route matrix already covers removed. Finished; the PR waits on
  review. Merging restarts the bot.
- Done: the refactor after B8 (#165) and its test table (#166), the
  last change on `main`.
- Next: nothing picked. The roadmap's Next up holds the order.
- Open questions: decision 0026 waits on the owner's Why to be accepted.
