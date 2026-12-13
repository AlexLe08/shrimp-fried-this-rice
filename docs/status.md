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
  changes, and decision 0031 (proposed, the Why left for the owner).
  README, roadmap and plans updated; waiting on review, then the PR.
- Done: #200, C1 (the source client), the last change on `main`.
- Next: C2b (the Lodestone section on the FFXIV page, with its routes),
  once C2 merges. C2b should reset a subscription's `since` when the
  server's locale changes, and tell `liveUpdates` a topic when the
  poller pauses a subscription, once the section shows it. F2 whenever
  the owner has tried the follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list); decision 0031's Why.
