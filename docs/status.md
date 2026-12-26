# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-25 by claude
- Issue: none (task 2.6c of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/refactor-minecraft-routes`. Done: the bridge list,
  settings and players in `dashboard/minecraftRoutes.ts`;
  `test/dashboard/fixtures.ts` in nine test files; the bridges' tests in
  `minecraftBridges.test.ts`; README's Project Structure, the roadmap's
  Done entry and the plan's row; reviewed (pass); PR #275 open. Next: the owner merges. 2.6d
  also drops `minecraftRoutes.ts`'s note that pairing stays in `app.ts`.
- Done: #274 (task 2.6b) is merged.
- Next: the plan's 2.6d (pairing, regenerate and remove into
  `minecraftRoutes.ts`, and their tests out of `servers.test.ts`).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
