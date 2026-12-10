# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/docs-automations-decisions`: R0 of
  `docs/plans/role-automations.md`, decision records 0027 (the Server
  Members intent) and 0028 (automations as a typed JSON spec), accepted
  with 0026 by the owner (2026-12-10), 0001 superseded in part by 0026;
  consequences the owner chose to address noted in the records, plan and
  roadmap; and the deploy leaving the bot running when only Markdown
  changed (`ci.yml`, `core/version.ts` with a test, the docs). Finished;
  the PR waits on review.
- Done: #168, the automations plan, the last change on `main`.
- Next: R1, the intent (`clientOptions.ts`, README's Local Setup,
  `ORACLE_CLOUD_DEPLOYMENT.md`), tried on the dev application. Both
  applications have the switch on (the owner, 2026-12-10).
- Open questions: none.
