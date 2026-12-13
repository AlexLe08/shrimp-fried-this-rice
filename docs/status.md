# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-13 by claude
- Issue: none
- Branch: `claude/feat-lodestone-event-button`, C4a of `docs/plans/ffxiv-page.md`:
  migration 16, `announcements.ts`, `eventButton.ts`,
  `ffxiv/events/interactionCreate.ts`, `core/zonedTime.ts`, the
  announcements route, with tests; README, roadmap and plan updated.
  Reviewed (two members submitting at once make one event, an event
  deleted in Discord frees its button, the same clock-change rule in every
  zone). The PR waits on the owner.
- Done: #205, C3b (maintenance events on the page), the last change on
  `main`.
- Next: C4b (the announcements switch in `web/src/LodestoneSection.tsx`,
  from the page's `announcements` block), once C4a merges; the owner
  tries events and the button live. F2 whenever the owner has tried the
  follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list).
