# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-26 by claude
- Issue: none (the owner's asks: close the deny list's gap, and cheaper
  reviews)
- Branch: `claude/docs-agents-account-reviewer-model`, stacked on #282.
  Done: decisions 0044 (agents' machine account, setup the owner's) and
  0045 (reviewer on Sonnet, Opus for deep-read candidates, no
  `check.sh` rerun on docs), both Proposed with the Why `TODO(Alex)`;
  0045 in AGENTS.md, the skill and reviewer.md. PR #283 open, reviewed on
  Opus, its findings fixed. The sandbox was tested
  for 0044's step 5 and leaves the keychain readable; the step now says
  so. Next: the owner's Whys, and 0044's setup.
- Done: #279, #280, #282 and quick-start-repo #8 are open.
- Next: the plan's 2.9 (`useLiveData` and the pickers).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
