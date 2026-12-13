# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-12 by claude
- Issue: none
- Branch: `claude/feat-lodestone-poller`, C2 of `docs/plans/ffxiv-page.md`:
  the Lodestone tables (migration 14), `storage.ts`, the poller as a
  scheduled check (`poller.ts`), the embed (`newsEmbed.ts`), the notifier
  (`newsEvents.ts`), the left-out warning logged only when its count
  changes, and decision 0031 (proposed; the owner's Why in, its typos fixed, and
  maintenance events opt-in by kind, the owner's call, in its
  Consequences and the plan's section table).
  README, roadmap and plans updated; reviewed (refusals for the post
  skipped rather than paused, a locale change restarting subscriptions);
  the PR waits on the owner.
- Done: #200, C1 (the source client), the last change on `main`.
- Next: C2b (the Lodestone section on the FFXIV page, with its routes),
  once C2 merges; its to-dos are in `docs/plans/ffxiv-page.md`'s C2
  entry (a live-updates topic on pause, re-checking the channel before
  each send). F2 whenever the owner has tried the follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list); whether making events could later move to an
  automation (recommended: no, C3 keeps them in Lodestone).
