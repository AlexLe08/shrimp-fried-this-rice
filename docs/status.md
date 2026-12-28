# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-27 by claude
- Issue: none (the owner's asks: file comments on each PR, the reviewer
  reading them, the review kept on the PR)
- Branch: `claude/docs-pr-file-comments`, PR #282. Done: AGENTS.md
  (Workflow, Review), the `/start-task` skill, the reviewer's file, the
  PR template's Review section, decision 0043 (Accepted with the owner's
  Why), and deny rules for merging and reviewing through `gh api`. File
  comments are kept short (about 500 characters, split into paragraphs
  when longer) and rewritten, not appended to, after fixes.
  quick-start-repo #8 has the same. Next: #283 (0044 and 0045), then
  the two-mode record (attended as a separate macOS user, unattended in
  cloud sessions).
- Done: #279 and #280 merged.
- Next: the plan's 2.9 (`useLiveData` and the pickers).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
