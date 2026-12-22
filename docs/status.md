# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-22 by claude
- Issue: none (decision 0040, #251, found that Create event trusts
  discord.js's cache; the owner chose to fix it next)
- Branch: `claude/fix-create-event-asks-discord`. Done: the button's
  and the form's check force the fetch, the button bounded at 1.5 s;
  tests, README's Lodestone note and the roadmap's Done entry. Reviewed
  (pass), nits fixed, PR opened. Next: the owner merges.
- Done: #251 (decision 0040) and #246 to #249 are merged.
- Next: roadmap Next up's items 1 to 4 (mostly the owner trying things
  live, F2 and Track C's C-later), then
  attachments on reminders.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
