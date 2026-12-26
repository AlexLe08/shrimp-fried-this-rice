# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-26 by claude
- Issue: none (the owner asked for it after trying #279 on the dev bot)
- Branch: `claude/fix-settings-sections-try-again`, stacked on
  `claude/refactor-app-load-hook` (#279). Done: Try again on the
  follow-ups and notices channel sections, with tests; README's Dashboard
  note and the roadmap's Done entry; reviewed, its fix in (a section's
  not found offers Try again); PR #280 open, stacked on #279. Next: the
  owner merges #279, then #280.
- Done: #279 (task 2.8) is open.
- Next: the plan's 2.9 (`useLiveData` and the pickers).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
