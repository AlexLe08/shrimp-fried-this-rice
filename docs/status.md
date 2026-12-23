# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-23 by claude
- Issue: none (the owner started F3c of `docs/plans/ffxiv-page.md` with
  `/start-task fc3`, taken as F3c)
- Branch: `claude/feat-trial-member-row-actions`. Done: the routes
  `POST /api/servers/<id>/ffxiv/trial-members/<entry id>` (edit),
  `…/snooze`, `…/resolve` and `…/remove` (moderator, asked afresh), by
  `/recruit`'s rules moved into `ffxiv/recruit/trialMembers.ts`, which
  `/recruit edit` and `snooze` now call; the section's Manage button and
  actions panel (`web/src/TrialMemberActions.tsx`); tests, README, the
  roadmap's Done entry and the plan; reviewed, its findings fixed (the
  edit sends only what was typed over; the size reason in the plan).
  Next: the PR, then the owner merges.
- Done: #259 (F3b), #257 (PR labels), #255 (collapsible FFXIV sections),
  #254 (F3a) and #253 (F2) are merged.
- Next: the other pages' collapsible sections (roadmap Later); then
  roadmap Next up's items 1 to 4 (mostly the owner trying things live,
  and Track C's C-later).
- Open questions: whether to make `pr-title` a required check; whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
