# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-14 by claude
- Issue: none
- Branch: `claude/docs-threat-model-automations`, docs only, from the owner's weekly
  status report (2026-12-07 to 12-14): decision 0035, the threat model and limits of 0028's automations, stacked on 0034's branch; Accepted
  by the owner on 2026-12-14, with a Why that picks six follow-ups (the cap per server
  queues runs for up to 30 minutes, then alerts moderators: the owner's
  choice on 2026-12-14); Decision and
  Consequences rewritten to match. The PR waits on the owner to merge it.
- Done: #208, C5a, the last change on `main`; #209, C5b, waits on the
  owner.
- Next: C5c, the `auto` switch and the counts on the FFXIV page, once
  C5b merges, branch `claude/feat-lodestone-auto-page`. The owner tries
  maintenance events and the buttons live on the dev server meanwhile.
  F2 whenever the owner has tried the follow-ups section live.
- Open questions: which
  `/collectionadmin` subcommands go dashboard-only (the roadmap's Later
  list); the order of 0035's six follow-ups, none started.
