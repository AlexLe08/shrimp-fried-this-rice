# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-24 by claude
- Issue: none (task 1.3 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/fix-guild-delete-every-area`. Done: `deleteGuildReminderData`,
  `deleteGuildRecruits` and `deleteGuildNews` in their areas'
  `storage.ts`, called by `reminders/events/guildDelete.ts` and
  `ffxiv/events/guildDelete.ts`; a test per handler, and
  `test/core/guildDeleteEveryTable.test.ts` over every table with a
  `guild_id` (checked to name the nine tables without the handlers);
  README's Features and Project Structure, the roadmap's Done entry and
  Later item, the plan's task marked; reviewed, its should-fix
  (pages told only on a change) and nits done; PR #264 open. Next: the
  owner merges.
- Done: #263 (task 1.2, decision 0042 with the owner's Why) is merged.
- Next: the plan's task 1.4 (an index for the follow-ups' due query),
  then 1.5 and 1.6, then part 2.
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
