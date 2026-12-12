# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-12 by claude
- Issue: none
- Branch: `claude/feat-ffxiv-page`, F1a of `docs/plans/ffxiv-page.md`:
  the follow-ups routes under `/api/servers/<id>/ffxiv/` for the
  server's moderators (`dashboard/ffxivRoutes.ts`,
  `ffxiv/recruit/followUpSettings.ts` from #187's branch), and
  `pages.ffxiv`, with tests. Finished; the PR waits on the owner.
- Done: #192, `/recruit` by the moderator tier, the last change on
  `main`.
- Next: F1b, the FFXIV page in `/app` (`web/src/followUps.ts` and
  `FollowUpsSection.tsx` from #187's branch, at `/ffxiv/follow-ups`,
  wording for moderators), based on this branch while it's open; then
  F1c, the commands' link helper and hints.
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list).
