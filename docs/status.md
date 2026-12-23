# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-22 by claude
- Issue: none (the owner asked for quick-start-repo's PR labelling
  workflow to be copied here, to stay consistent with the template)
- Branch: `claude/ci-pr-labels-from-title`, stacked on
  `claude/feat-collapsible-ffxiv-sections` (#255, which has the labels
  rule this changes). Done: `.github/workflows/pr-title.yml` copied from
  quick-start-repo (#7 there), AGENTS.md's Labels and `/start-task`'s
  step following it, README's CI section, decision 0041 (proposed), the roadmap's
  Done entry; reviewed, its findings fixed. Next: the owner merges #254
  and #255, then this.
- Done: #254 (F3a) and #255 (collapsible FFXIV sections, the labels
  rule) are open, CI green; #253 (`/recruit config` removed), #252 and #251 are merged.
- Next: the other pages' collapsible sections (roadmap Later, a
  session of its own); F3b (adding a trial member from the page), then F3c (a row's
  edit, snooze, resolve and remove); then roadmap Next up's items 1 to
  4 (mostly the owner trying things live, and Track C's C-later).
- Open questions: decision 0041's Why (and quick-start-repo's 0008's);
  whether to make `pr-title` a required check; whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
