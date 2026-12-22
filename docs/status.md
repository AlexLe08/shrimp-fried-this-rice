# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-21 by claude
- Issue: none (the weekly status report for 2026-12-14 to 12-20 found
  that decision 0033, the Guild Scheduled Events intent, #213, has no
  threat model or Revisit when line, which 0037 asks of a change to the
  bot's intents)
- Branch: `claude/docs-threat-model-scheduled-events-intent`. Done:
  decision 0040 (proposed), a companion to 0033 like 0034 to 0036, and
  its index row. Reviewed and fixed, PR #251; the owner wrote the
  Why and accepted it on 2026-12-22. Next: the owner merges, then a
  fix for Create event trusting a cache that missed a deletion (0040).
- Done: #246 to #249 (the four workflow fixes) are merged.
- Next: roadmap Next up's items 1 to 4 (mostly the owner trying things
  live, F2 and Track C's C-later), then
  attachments on reminders.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
