# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-26 by claude
- Issue: none (the owner asked for file comments on each PR and the
  reviewer reading them, here and in quick-start-repo)
- Branch: `claude/docs-pr-file-comments`. Done: AGENTS.md (Workflow,
  Review), the `/start-task` skill, the reviewer's instructions, and
  decision 0043 (Proposed, its Why `TODO(Alex)`); PR #282 open, file
  comments posted, reviewed and its findings fixed. quick-start-repo #8
  has the same. The deny list now also blocks merging and reviewing
  through `gh api`. Next: decision 0044 (agents' account, reviewer model),
  stacked on this branch; the owner's Why for 0043.
- Done: #279 and #280 are open (#280 stacked on #279).
- Next: the plan's 2.9 (`useLiveData` and the pickers).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
