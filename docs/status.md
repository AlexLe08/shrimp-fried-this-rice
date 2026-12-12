# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-12 by claude
- Issue: none
- Branch: `claude/docs-ffxiv-page-record` (#191), docs only: F0 of
  `docs/plans/ffxiv-page.md`, decision 0030, accepted by the owner, for
  the FFXIV page (named FFXIV) and Lodestone on the dashboard. Finished;
  the PR waits on the owner.
- Done: #189, the FFXIV page plan, the last change on `main`.
- Next: F0b, every `/recruit` subcommand checking the moderator tier in
  code (`tiersOf`, as `/collectionadmin` does), then F1, the FFXIV page
  and the follow-ups section, from #187's closed branch
  `claude/feat-follow-ups-on-settings-page` (the plan lists what to
  take).
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list). If #188's deploy hasn't been approved yet,
  the owner first checks the latest off-VM copy of `bot.db` for servers
  with chosen usernames roles or Manage Server allowed (decision 0029's
  Consequences).
