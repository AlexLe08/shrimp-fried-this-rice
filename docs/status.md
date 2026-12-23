# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-23 by claude
- Issue: none (the owner started F3b of `docs/plans/ffxiv-page.md` with
  `/start-task f3b`)
- Branch: `claude/feat-add-trial-member-from-page` (#259). Done: `/recruit
  add`'s rules moved into `addTrialMember` (`ffxiv/recruit/trialMembers.ts`),
  the command calling it; `POST /api/servers/<id>/ffxiv/trial-members`
  (moderator, asks Discord afresh); the list's answer gains the server's
  days and the form's limits, and a days change tells `recruitsTopic`;
  the section's add form; tests, README, roadmap's Done entry and the
  plan; reviewed (pass, nits answered in the PR). Next: the owner
  merges.
- Done: #257 (PR labels), #255 (collapsible FFXIV sections), #254 (F3a)
  and #253 (F2) are merged.
- Next: F3c (a row's edit, snooze, resolve and remove), then the other
  pages' collapsible sections (roadmap Later); then roadmap Next up's
  items 1 to 4 (mostly the owner trying things live, and Track C's
  C-later).
- Open questions: whether to make `pr-title` a required check; whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
