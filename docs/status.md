# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-13 by claude
- Issue: none
- Branch: `claude/feat-lodestone-events-page`, C3b of `docs/plans/ffxiv-page.md`:
  the Maintenance events part of the Lodestone section in `/app`
  (`web/src/lodestone.ts`, `web/src/LodestoneSection.tsx`, their tests),
  on C3a's route. README, roadmap and plan updated; reviewed (no save on
  with no kinds, the Create Events warning only once on, a paused
  Maintenance named). The PR waits on the owner.
- Done: #204, C3a (maintenance events, the bot's side), the last change
  on `main`.
- Next: the owner tries events live on the dev server (the plan's C3
  entry lists what's unverified); then C4. F2 whenever the owner has
  tried the follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list).
