# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-24 by claude
- Issue: none (task 2.1 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/refactor-lodestone-post-event`. Done: `postEvent.ts`
  (limits, `postEventOptions`, `createPostEvent`, the events' guild and
  client types); the button, `auto` mode and maintenance events use it;
  `eventLink` exported from `newsEmbed.ts`; `discordRefusalCode` in
  `core/discord.ts`, used by the 11 checks; tests; README's Project
  Structure, the roadmap's Done entry and the plan's task; reviewed
  (pass), its test for `auto` mode's unrecorded event added; PR #268 open.
  Next: the owner merges.
- Done: #267 (task 1.6) is merged; part 1 of the plan is complete.
- Next: the plan's 2.2 (ping roles and channel choices shared).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
