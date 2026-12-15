# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-14 by claude
- Issue: none
- Branch: `claude/feat-lodestone-auto-page`, C5c of
  `docs/plans/ffxiv-page.md`: the Lodestone section's Events from
  announcements part offering Off, the Create event button and Automatic
  (`web/src/LodestoneSection.tsx`, `web/src/lodestone.ts`), with
  Automatic's recent counts. Tested; README, roadmap and
  plan updated; reviewed (the counts' wording, the README's Design
  notes, a named Save). The PR publishes the site only.
- Done: #215 (the Lodestone sources' answers capped, the feed read in
  linear time), the last change on `main`.
- Next: the owner tries maintenance events, the buttons and Automatic
  live on the dev server. Then decision 0036's other gaps (redirects, a
  host allowlist, a cap on new items per read), 0035's follow-ups, or
  Track C's C-later, in the owner's order. F2 whenever the owner has
  tried the follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list); the order of 0035's six follow-ups and of
  0036's remaining gaps.
