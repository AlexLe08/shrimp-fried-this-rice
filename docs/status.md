# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-20 by claude
- Issue: none (roadmap Later's client-side navigation in `/app`, which
  this PR moves to Done; the owner asked for the two Later items below in
  the same PR, as later commits)
- Branch: `claude/feat-app-client-side-navigation`. Done: client-side
  navigation (`web/src/navigation.ts`, `App.tsx`, the two pages'
  redirects, `CollectionPage`'s leave guard), tests, README and roadmap;
  then `__resetForTests` clearing every table SQLite lists; then the
  startup schema check (`schemaProblems` in `core/database.ts`).
  `scripts/check.sh` passes; reviewed (passed, nits fixed). PR open;
  next: the owner merges.
- Done: P10 (#244) is merged.
- Next: after this PR, roadmap Next up's items 1 to 4 (mostly the owner
  trying things live, F2 and Track C's C-later), then attachments on
  reminders.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
