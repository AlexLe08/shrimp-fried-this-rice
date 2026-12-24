# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-24 by claude
- Issue: none (task 1.4 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/fix-recruits-due-index`. Done: migration 18 in
  `core/database.ts` (`recruits_due`, partial, additive); a test of the
  query's plan in `test/ffxiv/recruit/storage.test.ts` (checked to fail
  without the index); `migrations.test.ts` at version 19 with
  `BEFORE_DUE_INDEX` and a test from version 18; the roadmap's Done
  entry and the plan's task marked; reviewed (pass), its nit fixed; PR
  #265 open, CI green. Next: the owner merges.
- Done: #264 (task 1.3, leaving a server deletes every area's data) is
  merged.
- Next: the plan's task 1.5 (`/app` checks streamed data, and an error
  boundary), then 1.6, then part 2.
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
