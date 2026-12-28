# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-28 by claude
- Issue: none (the owner's ask: decision 0044's setup, steps 4 onwards)
- Branch: `claude/docs-ruleset-step-4-set`, PR #286: AGENTS.md, the
  README and the roadmap say the ruleset is set (0044's step 4, done by the owner 2026-12-28).
  Also the check that it holds: this PR, opened by `AlexLe08-dev`, should
  stay blocked with CI green until the owner approves it.
- Done: #285 merged (CODEOWNERS, decision 0046 accepted).
- Next: the owner sets up step 5 (agents as a separate macOS user);
  then roadmap Next up item 8 and the refactor's 2.9.
- Open questions: whether quick-start-repo gets its own `CODEOWNERS`
  and ruleset change; whether to make `pr-title` a required check;
  whether the preview should apply `_headers`' policy (taken as yes in
  P4b, as recommended, until the owner says otherwise); which
  `/collectionadmin` subcommands go dashboard-only; the order of 0035's
  six follow-ups; whether 20 a day is the right Lodestone cap.
