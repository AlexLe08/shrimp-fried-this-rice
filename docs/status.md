# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-23 by claude
- Issue: none (task 1.2 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/fix-stream-openings-uncounted`. Done: `STREAM_ROUTES`
  in `dashboard/app.ts` (the four stream routes, none counted towards
  the 120), two tests in `servers.test.ts` (the 120 one checked to fail
  with the old pattern), decision 0042 (the trial members' stream
  counted towards neither budget; Why left as `TODO(Alex)`), 0039's
  status, README's rate limits, the roadmap's Done entry and the plan's
  task marked; reviewed, its README fix and
  nits done; PR #263 open. Next: the owner merges.
- Done: #262 (task 1.1) is merged.
- Next: the plan's task 1.3 (leaving a server deletes its reminders,
  `/recruit` and Lodestone data), then 1.4 to 1.6, then part 2.
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
