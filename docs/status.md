# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-20 by claude
- Issue: none (the owner asked for four workflow fixes from a review of
  recent sessions, one PR each, in this order: attribution off,
  `scripts/pr-size.sh`, a test of the README's Project Structure, a
  `/start-task` skill)
- Branch: `claude/chore-pr-size-script` (2 of 4, PR #247). Done:
  `scripts/pr-size.sh`, the reviewer counting with it, AGENTS.md's
  Commands and README's Available Scripts; reviewed, fixes made; `main`
  merged in after #246; at the owner's ask, the flaky after-Save focus
  check in `web/test/CatalogPage.test.tsx` now waits for focus. Next: the
  owner merges.
- Done: #246 (Claude Code's attribution turned off) is merged.
- Next: #248 (the Project Structure test) and #249 (`/start-task`,
  stacked on this PR); then roadmap Next up's items 1 to 4 (mostly the
  owner trying things live, F2 and Track C's C-later), then attachments
  on reminders.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
