# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-12 by claude
- Issue: none
- Branch: `claude/feat-lodestone-source`, C1 of `docs/plans/ffxiv-page.md`:
  `src/ffxiv/lodestone/source.ts` and `lodestoneNews.ts`, tested against
  C0's fixtures, README and roadmap updated. Finished; the PR waits on
  the owner.
- Done: #199, C0 (the Lodestone sources verified), the last change on
  `main`.
- Next: C2 (storage, the poller as a scheduled check, the embed, the
  `newsEvents.ts` hook and Track C's decision record), once C1 merges,
  per "Suggested pull request order" in `docs/plans/ffxiv-page.md`,
  branch `claude/feat-lodestone-poller`. C1 warns of left-out items on every
  fetch; C2's poller could log only when that count changes, so one bad
  item doesn't log every 10 minutes. F2 whenever the owner has tried
  the follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list).
