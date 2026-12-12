# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-12 by claude
- Issue: none
- Branch: `claude/feat-recruit-ffxiv-hints`, F1d of
  `docs/plans/ffxiv-page.md`: `/recruit`'s hints name the FFXIV page,
  linked where the bot has a dashboard (`core/dashboardUrl.ts`), and
  `add`'s `days` description names it. Finished; the PR waits on the
  owner.
- Done: #196, `/servers` linking every page, the last change on `main`.
- Next: F2, `/recruit config` removed, once the owner has tried the FFXIV
  page's follow-ups section live (the plan lists the hints, comments and
  tests it changes); then C0, verifying the Lodestone sources.
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list).
