# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-server-members-intent`: R1 of
  `docs/plans/role-automations.md` (decision 0027). The intent and
  partial, a refused intent stopping with exit 0
  (`core/gatewayClose.ts`), shutdowns that don't overlap, comments and
  docs. Tried on the dev application (the plan's findings). Finished;
  the PR waits on review.
- Done: #169, decisions 0026 to 0028 accepted and Markdown-only merges
  leaving the bot running, the last change on `main`.
- Next: R2, the automations' spec (`src/automations/spec.ts`, its
  validator) and storage (the migration, `storage.ts`), with
  `src/automations/` added to AGENTS.md's list of areas.
- Open questions: none.
