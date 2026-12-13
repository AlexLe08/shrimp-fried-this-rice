# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-13 by claude
- Issue: none
- Branch: `claude/feat-lodestone-announcements-page`, C4b of
  `docs/plans/ffxiv-page.md`: the Event buttons on announcements part of
  the Lodestone section in `/app` (`web/src/lodestone.ts`,
  `web/src/LodestoneSection.tsx`, their tests), on C4a's route. README,
  roadmap and plan updated; reviewed (the bot without Create Events warned
  of, a mode from a later bot read as off rather than losing the section).
  The PR waits on the owner.
- Done: #206, C4a (the Create event button's bot side), the last change
  on `main`.
- Next: the owner tries maintenance events and the button live on the
  dev server; then C5 (`auto` mode). F2 whenever the owner has tried the
  follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only (the
  roadmap's Later list).
