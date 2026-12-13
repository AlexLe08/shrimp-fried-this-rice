# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-13 by claude
- Issue: none
- Branch: `claude/feat-lodestone-section`, C2b of `docs/plans/ffxiv-page.md`,
  split in two like F1: this branch is C2b1, the bot's side (the Lodestone
  section's routes, its live-updates topic, the poller re-checking a
  subscription before each send), with decision 0031 marked Accepted
  (forgotten when C2 merged). C2b2, the section in `/app`, follows.
  In progress: 0031 accepted; storage tells a live-updates topic and the
  poller re-reads each post before sending it (committed); the routes next.
- Done: #201, C2 (the poller, its tables, posts and notifier), the last
  change on `main`.
- Next: finish C2b1 (`src/ffxiv/lodestone/lodestoneSettings.ts`, the
  routes in `dashboard/ffxivRoutes.ts`, tests in `test/dashboard/ffxivApi.test.ts`),
  then C2b2. F2 whenever the owner has tried the follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list).
