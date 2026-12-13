# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-13 by claude
- Issue: none
- Branch: `claude/feat-lodestone-section-page`, C2b2 of `docs/plans/ffxiv-page.md`:
  the Lodestone section on the FFXIV page in `/app`
  (`web/src/lodestone.ts`, `web/src/LodestoneSection.tsx`, their tests),
  on C2b1's routes. README, roadmap and plan updated; reviewed (the
  section asked for once before its stream, so a refused moderator never
  sees it; plainer rate-limit text; a kept channel explained). The PR
  waits on the owner.
- Done: #202, C2b1 (the Lodestone section's routes, decision 0031
  accepted), the last change on `main`.
- Next: the owner tries the section live; then C3 (maintenance events)
  per the plan's order. F2 whenever the owner has tried the follow-ups
  section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list).
