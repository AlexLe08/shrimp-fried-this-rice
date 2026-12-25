# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-25 by claude
- Issue: none (task 2.2 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/refactor-ping-roles-shared`. Done: `canPing`,
  `pingRoleRefusal`, `pingableRoles`, `PingRole(sGuild)`,
  `choosableChannels`, `channelChoices` by type in `core/postChannels.ts`; the
  follow-ups' and Lodestone's settings use them; `isFollowUpDays` in
  `recruit/storage.ts`; tests; README's Project Structure, the roadmap's
  Done entry and the plan's task; reviewed (pass), its two nits taken.
  PR #269 open. Next: the owner merges.
- Done: #268 (task 2.1) is merged.
- Next: the plan's 2.3 (one capped fetch for outside sources).
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
