# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-24 by claude
- Issue: none (task 1.6 of `docs/plans/refactor-after-ffxiv-page.md`,
  with the owner's additions: the flaky focus tests and Dependabot's
  hono bump, #258)
- Branch: `claude/fix-small-review-findings`. Done: hono 4.13.28; the
  `/recruit` subcommands answer every refusal (`replyNotOpen`), resolve
  and remove through `trialMembers.ts`; the failed-command log's
  context; the two forms' controls off while saving; Lodestone's
  doubled labels; six focus tests wait for focus; a HEAD test that
  fails on hono 4.13.21; reviewed (pass), its plan note and missed flake
  taken; tests (each checked
  to fail on `main`); the roadmap's Done entry and the plan's task.
  PR #267 open. Next: the owner merges.
- Done: #266 (task 1.5) is merged.
- Next: part 2 of the plan (2.1, `postEvent.ts`), in order.
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
