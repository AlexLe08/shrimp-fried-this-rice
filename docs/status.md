# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-11 by claude
- Issue: none
- Branch: `claude/refactor-automations-routes`, PR 5 and last of the
  refactor after automations (the owner, 2026-12-11), stacked on PR 3
  (`claude/refactor-channel-choices`, #182, on #181, on #180, on #179):
  the Automations routes in `dashboard/automationsRoutes.ts`. Finished;
  the PR waits on review.
- Done: #178, the last change on `main`.
- Next: the three settings moves (#185 to #187) were cancelled by the
  owner on 2026-12-11: a setting used by one feature stays with it, and
  decision 0030 is withdrawn. Proposed instead, waiting on the owner's
  go-ahead: who sees usernames on the collections page follows the
  admin and moderator tiers (decision 0025), and its own setting goes
  (a record superseding 0021, and a schema change to agree first).
- Open questions: none.
