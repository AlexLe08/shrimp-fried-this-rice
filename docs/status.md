# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-22 by claude
- Issue: none (the owner asked for the FFXIV page's sections to collapse
  by their headings, and the other pages' later, in a session of their own)
- Branch: `claude/feat-collapsible-ffxiv-sections`, stacked on
  `claude/feat-trial-members-list` (#254, F3a), as the page's sections
  include its Trial members. Done: `PageSection`'s `collapsible`, the
  FFXIV page's three sections using it, tests, README, the roadmap's
  Done entry and a Later item for the other pages; reviewed, its
  findings fixed. Also AGENTS.md's rule for PR labels, and the
  `/start-task` step that applies them (the owner, 2026-12-22). Next: the owner merges #254, then this.
- Done: #254 (F3a, the trial members list) is open, CI green; #253 (`/recruit config` removed), #252 and #251 are merged.
- Next: the other pages' collapsible sections (roadmap Later, a
  session of its own); F3b (adding a trial member from the page), then F3c (a row's
  edit, snooze, resolve and remove); then roadmap Next up's items 1 to
  4 (mostly the owner trying things live, and Track C's C-later).
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
