# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-25 by claude
- Issue: none (task 2.5 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/refactor-route-deps`. Done: `dashboard/routeGuards.ts`
  (`RouteDeps`, `afresh`); `jsonLimit` and `idParam` in
  `requestBody.ts`; the route files use them; tests; README's Project
  Structure, the roadmap's Done entry and the plan's task; reviewed
  (pass, a deep-read candidate), its nits taken; PR #272 open. Next: the owner merges.
- Done: #271 (task 2.4) is merged.
- Next: the plan's 2.6a (the first part of `dashboard/app.ts` split by
  area).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
