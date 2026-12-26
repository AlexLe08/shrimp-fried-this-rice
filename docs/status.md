# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-26 by claude
- Issue: none (task 2.7 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/refactor-event-button-split`. Done: `eventButton.ts`
  split into `eventForm.ts`, `createEventButton.ts` and
  `autoEventButtons.ts`, its tests the same way; README's Project
  Structure, the roadmap's Done entry and the plan's heading; reviewed
  (pass, a deep-read candidate by size); PR #278 open. Next: the owner
  merges.
- Done: #277 (task 2.6e) is merged, ending 2.6.
- Next: the plan's 2.8 (`/app`'s `useBotLoad`).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
