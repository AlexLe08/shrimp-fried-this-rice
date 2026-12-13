# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-13 by claude
- Issue: none
- Branch: `claude/feat-lodestone-section`, C2b1 of `docs/plans/ffxiv-page.md`
  (C2b split in two like F1, recorded in the plan): the Lodestone
  section's routes (`dashboard/ffxivRoutes.ts`, `ffxiv/lodestone/lodestoneSettings.ts`),
  its live-updates topic, the poller re-reading each post before sending
  it and keeping its last read for the test post, and decision 0031
  marked Accepted (forgotten when C2 merged). README, roadmap and plan
  updated; reviewed (the test post's page read before the send, the
  region and toggle saved in one transaction). The PR waits on the owner.
- Done: #201, C2 (the poller, its tables, posts and notifier), the last
  change on `main`.
- Next: C2b2, the Lodestone section in `/app` (`web/src/`, beside
  `FollowUpsSection.tsx`), on the routes C2b1 adds, once C2b1 merges,
  branch `claude/feat-lodestone-section-page`. F2 whenever the owner has
  tried the follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list).
