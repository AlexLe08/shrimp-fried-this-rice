# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-09 by claude
- Issue: none
- Branch: `claude/test-catalog-guards`: one table in
  `test/dashboard/catalog.test.ts` for every catalog write's checks past
  the guard (body type, timeout, role taken), replacing 13 tests that
  each checked one route. Finished; the PR waits on review. Tests only,
  but merging restarts the bot. `claude/refactor-collections` (the
  refactor after B8) is open beside it; whichever merges second rebases
  this file.
- Done: B8 (#159 to #164); #159 (AGENTS.md) is the last change on `main`.
- Next: nothing picked. The roadmap's Next up holds the order.
- Open questions: decision 0026 waits on the owner's Why to be accepted.
