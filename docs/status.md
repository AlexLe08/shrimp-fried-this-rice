# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-automations-runner`: R3b of
  `docs/plans/role-automations.md`: `src/automations/runner.ts`, the
  scheduler's check carrying due runs through `wait`, `check` and
  `post` (refusals pause, network errors retry, progress saved per
  step), in `ready.ts`'s list. Finished; the PR waits on review.
- Done: #172, member events starting runs, the last change on `main`.
- Next: R4, the API: `/api/servers/:guildId/automations` (list,
  create, edit, switch, delete), admin (decision 0025), checked fresh
  (decision 0012), in `ROUTE_ACCESS`'s tests; `parseSpec`'s problems as
  400s naming the field; the role check (`rolesChangedBy`: the admin
  must be able to manage each role a step gives or takes); each
  channel and role belongs to the server, @everyone refused; a save
  that starts watching a role seeds it (fetch the members, then
  `catchUpServer`); a topic for live updates (decision 0020), told by
  `storage.ts`'s writers, `pauseAutomation` included; the loop check
  waits for R6's role steps.
- Open questions: none.
