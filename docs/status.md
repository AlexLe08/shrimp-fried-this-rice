# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-12 by claude
- Issue: none
- Branch: `claude/feat-server-list-links`, F1c of
  `docs/plans/ffxiv-page.md`: `/servers` lists servers where the user is
  a moderator, admins included, and links every page they may open
  (FFXIV for moderators, Automations for admins, which it had left out),
  in `/app`'s navigation order. Based on #195 (F1b), itself on #194
  (F1a), while they're open. Finished; the PR waits on the owner.
- Done: #192, `/recruit` by the moderator tier, the last change on
  `main`; #194 (F1a) and #195 (F1b) wait on the owner's merge.
- Next: F1d, the commands' link helper (`DASHBOARD_URL` for commands)
  and the hints naming the FFXIV page (`followUpsBlockedNotice`, `add`'s
  `days` description), re-registering `/recruit`; then F2 after the
  owner's live try.
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list).
