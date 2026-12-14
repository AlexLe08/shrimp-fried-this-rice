# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-14 by claude
- Issue: none
- Branch: `claude/feat-lodestone-auto-events`, C5b of
  `docs/plans/ffxiv-page.md`: migration 17, `ffxiv/lodestone/autoEvents.ts`,
  the poller asking the Atom feed once per feed per read, the Fix times
  and Remove event buttons, the announcements route taking `auto` and
  the section's `autoEvents` counts. README, roadmap and plan updated;
  reviewed (Manage Events for Fix times and Remove event, one event per
  post between the bot and a member's form, the counts' 90 days, the
  auto path's failures tested). The PR waits on the owner.
- Done: #208, C5a (reading an announcement's times from its post), the
  last change on `main`.
- Next: C5c, the `auto` switch and the counts on the FFXIV page, once
  C5b merges, branch `claude/feat-lodestone-auto-page`. The owner tries
  maintenance events and the buttons live on the dev server meanwhile.
  F2 whenever the owner has tried the follow-ups section live.
- Open questions: whether to add the Guild Scheduled Events intent, so
  events deleted in Discord are counted at once (the plan's C5b entry);
  which `/collectionadmin` subcommands go dashboard-only (the roadmap's
  Later list).
