# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-13 by claude
- Issue: none
- Branch: `claude/feat-lodestone-auto-announcements`, C5a of
  `docs/plans/ffxiv-page.md` (C5 split in three there):
  `src/ffxiv/lodestone/lodestoneFeed.ts` (post bodies from the Atom
  feeds) and `announcementTimes.ts` (the times a body gives, or why
  not), nothing calling them; tests against the fixtures, a new EU
  topics one; decision 0032 proposed (its Why for the owner); README,
  roadmap and plan updated; reviewed (an offset zone, a deadline read
  as a start, an edit note saying more, EU's reads now tested); the
  owner wrote 0032's Why (still Proposed: C5b marks it Accepted, as C2b1
  did 0031). The PR waits on the owner.
- Done: #207, C4b (the Create event button's switch on the page), the
  last change on `main`.
- Next: C5b, `auto` mode's bot side, per the plan's C5b brief, branch
  `claude/feat-lodestone-auto-events`, once C5a merges; then C5c, the
  switch on the page. The owner tries maintenance events and the button
  live on the dev server meanwhile. F2 whenever the owner has tried the
  follow-ups section live.
- Open questions: which
  `/collectionadmin` subcommands go dashboard-only (the roadmap's Later
  list).
