# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-23 by claude
- Issue: none (task 1.1 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/fix-auto-event-asks-discord`. Done: `askEventExists`
  in `ffxiv/lodestone/eventButton.ts`, #252's forced fetch, now also
  behind Fix times's submit, Remove event and its confirmation; a test
  per caller (checked to fail without the fix); README's design note,
  the roadmap's Done entry and the plan's task marked; reviewed, its two
  nits fixed; PR #262 open. Next: the owner merges.
- Done: #261 (the plan, with the owner's four calls) is merged.
- Next: the plan's task 1.2 (stream openings uncounted, with a short
  record for the trial members' stream), then 1.3 to 1.6, then part 2.
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
