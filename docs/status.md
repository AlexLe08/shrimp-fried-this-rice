# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-11 by claude
- Issue: none
- Branch: `claude/docs-automation-commands-record`: R7a of
  `docs/plans/role-automations.md`, docs only: decision 0029 (commands
  defined per server, as an automation's trigger), Proposed with its
  Why as `TODO(Alex)`; the plan's R7 split into R7a to R7d.
  Written; the PR waits on review and the owner's Why.
- Done: #177, role steps and join roles, the last change on `main`.
- Next: R7b, the spec and the sync, once 0029 is accepted.
  Not tried live from R6: a join role after screening, a chain with the
  box on and off, a role above the bot pausing.
- Open questions: for the owner, in 0029: one command per automation
  (in the trigger) rather than a table of commands; access as everyone
  or Discord's Administrators only (not 0025's admins), finer rules
  through conditions; a switched-off
  automation's command removed from the server.
