# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-13 by claude
- Issue: none
- Branch: `claude/feat-lodestone-maintenance-events`, C3 of `docs/plans/ffxiv-page.md`,
  split like C2b: this is C3a, the bot's side (migration 15, the
  classifier `maintenance.ts`, `maintenanceEvents.ts` called by the poller
  after a maintenance post, and the section's events route). C3b, the
  setting in `/app`, follows. Done on this branch: the migration,
  classifier, events, route and page data, with tests; README, roadmap
  and plan updated; reviewed (several data centers per title, a data
  center's emergency its own, an event ended when a follow-up says the
  maintenance ended, the deferred rule recorded). The PR waits on the owner.
- Done: #203, C2b2 (the Lodestone section in `/app`), the last change on
  `main`.
- Next: C3b (the events setting in `web/src/LodestoneSection.tsx`, from
  the page's `events` block), once C3a merges. F2 whenever the owner has tried the
  follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list).
