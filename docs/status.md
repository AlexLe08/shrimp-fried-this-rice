# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-22 by claude
- Issue: none (the owner asked for the FFXIV page to list the trial
  members and do what `/recruit`'s subcommands do; planned as F3 in
  `docs/plans/ffxiv-page.md`)
- Branch: `claude/feat-trial-members-list`, F3a. Done: the list's
  routes and stream, storage telling `recruitsTopic`, the section in
  `/app`, tests, README and the roadmap's Done entry; reviewed, its two
  nits fixed. Next: the owner merges.
- Done: #253 (`/recruit config` removed), #252 and #251 are merged.
- Next: F3b (adding a trial member from the page), then F3c (a row's
  edit, snooze, resolve and remove); then roadmap Next up's items 1 to
  4 (mostly the owner trying things live, and Track C's C-later).
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
