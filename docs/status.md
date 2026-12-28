# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-27 by claude
- Updated: 2026-12-27 by claude
- Issue: none (the owner's asks: close the deny list's gap, and cheaper
  reviews)
- Branch: `claude/docs-agents-account-reviewer-model`, PR #283, on
  `main` since #282 merged. Done: decisions 0044 (agents' machine
  account, setup the owner's; the owner's Why written) and 0045
  (reviewer on Sonnet, Opus for deep-read candidates, no `check.sh`
  rerun on docs CI passed), both Accepted 2026-12-27 with the owner's
  Whys; the Review section names the reviewing model; 0045 in AGENTS.md,
  the skill and reviewer.md. Reviewed on Opus, findings fixed. The
  sandbox was tested for 0044's step 5 and leaves the keychain readable.
  Next: the owner sets up 0044, then merges #283 and quick-start-repo
  #8; then roadmap Next up item 8 (agents in two modes) and the
  refactor's tasks 2.9 to 2.11 (item 7), each in a new session.
- Done: #279, #280 and #282 merged; quick-start-repo #8 open.
- Next: the plan's 2.9 (`useLiveData` and the pickers).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
