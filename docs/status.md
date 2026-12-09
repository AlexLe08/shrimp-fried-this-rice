# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-09 by claude
- Issue: none
- Branch: `claude/refactor-collections`: a refactor of the collections
  code after B8, no behaviour change. Done so far: the member notices,
  `shown` and `itemCount` in `src/collections/messages.ts` (the
  dashboard imported them from a subcommand helpers file), one `shown`
  for both commands; one object guard for `collectionsApi.ts`'s readers,
  and `collectionList` counting members in SQL. Left: folding the
  collection routes' repeated refusal, JSON and fresh-rights blocks in
  `dashboard/app.ts`.
- Done: B8 (#159 to #164); #159 (AGENTS.md) is the last change on `main`.
- Next: after this PR, a `test:` PR turning the catalog routes' scattered
  guard tests (`test/dashboard/catalog.test.ts`) into one table.
- Open questions: decision 0026 waits on the owner's Why to be accepted.
