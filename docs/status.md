# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-12 by claude
- Issue: none
- Branch: `claude/docs-ffxiv-page-record` (#191), docs only: F0 of
  `docs/plans/ffxiv-page.md`, decision 0030 for the FFXIV page and
  Lodestone on the dashboard. The owner wrote the Why (typos fixed); the
  follow-ups' settings follow the moderator tier, `/recruit config`
  checking it in code until F2. The page is named FFXIV. Still Proposed
  until the owner sets it Accepted; the PR waits on the owner.
- Done: #189, the FFXIV page plan, the last change on `main`.
- Next: F1, the FFXIV page and the follow-ups section, from #187's
  closed branch `claude/feat-follow-ups-on-settings-page` (the plan
  lists what to take), with `/recruit config`'s tier check.
- Open questions: whether `/recruit`'s other subcommands (`add`, `edit`,
  `resolve`, `snooze`, `remove`, `list`) check the tier in code too, or
  only `config`. If #188's deploy hasn't been approved yet, the owner
  first checks the latest off-VM copy of `bot.db` for servers with
  chosen usernames roles or Manage Server allowed (decision 0029's
  Consequences).
