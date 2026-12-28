# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-28 by claude
- Issue: none (the owner's ask: decision 0044's setup, steps 4 onwards)
- Branch: `claude/docs-agents-token-codeowners`, the first PR opened as
  the machine account `AlexLe08-dev`. Holds decision 0046 (accepted
  2026-12-28 with the owner's Why; 0044 superseded in part; the classic `public_repo` token in place of 0044's fine-grained one,
  no `settings.local.json` copy into worktrees),
  `.github/CODEOWNERS` (`* @AlexLe08`), AGENTS.md's line on the machine
  account (0044's step 6) and the roadmap's Done entry.
- Done: #283 merged; 0044's steps 1 to 3 set up by the owner
  (2026-12-27).
- Next: the owner merges this PR, then sets the ruleset (0044's step 4:
  one approval, code owners, most recent push, Repository admin bypass
  for pull requests only), then step 5 (agents as a separate macOS
  user). Then roadmap Next up item 8 and the refactor's 2.9.
- Open questions: whether quick-start-repo gets its own `CODEOWNERS`
  and ruleset change; whether to make `pr-title` a required check;
  whether the preview should apply `_headers`' policy (taken as yes in
  P4b, as recommended, until the owner says otherwise); which
  `/collectionadmin` subcommands go dashboard-only; the order of 0035's
  six follow-ups; whether 20 a day is the right Lodestone cap.
