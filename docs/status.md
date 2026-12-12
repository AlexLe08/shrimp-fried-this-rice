# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-12 by claude
- Issue: none
- Branch: `claude/feat-ffxiv-page-web`, F1b of
  `docs/plans/ffxiv-page.md`: the FFXIV page in `/app`
  (`/app/servers/<id>/ffxiv`, FFXIV in the navigation) with the trial
  member follow-ups section, from #187's branch. Based on #194 (F1a)
  while it's open. Finished; the PR waits on the owner.
- Done: #192, `/recruit` by the moderator tier, the last change on
  `main`; #194 (F1a, the routes) waits on the owner's merge.
- Next: F1c, the commands' link helper (`DASHBOARD_URL` for commands)
  and the hints naming the FFXIV page (`followUpsBlockedNotice`, `add`'s
  `days` description), re-registering `/recruit`; then F2 after the
  owner's live try.
- Open questions: whether `/servers` should link the FFXIV page for a
  moderator who has no other page there; which `/collectionadmin`
  subcommands go dashboard-only (the roadmap's Later list).
