# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-23 by claude
- Issue: none (the owner asked with `/start-task` for a refactoring
  session covering the code since the last refactor, #179 to #184)
- Branch: `claude/docs-plan-refactor-after-ffxiv-page`. Done: four
  read-only reviews (the bot's FFXIV code, the dashboard's routes,
  `web/src`, and cross-cutting: data lifecycle, indexes, coverage,
  dependencies, dead exports), their behaviour claims checked against
  the code, and the plan written in
  `docs/plans/refactor-after-ffxiv-page.md`, with roadmap Next up item 7.
  Next: the owner answers the plan's four questions and merges it.
- Done: #253 (remove `/recruit config`) to #260 are merged.
- Next: the plan's part 1, from task 1.1 (Fix times and Remove event ask
  Discord, not the cache), then part 2 in order. Task 1.3 waits for
  question 1.
- Open questions: the plan's four (delete reminders, `/recruit` and
  Lodestone data on leaving a server; the trial members' stream budget;
  splitting `lodestone/storage.ts`; testing load failures once); whether
  to make `pr-title` a required check; whether the preview should apply
  `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
