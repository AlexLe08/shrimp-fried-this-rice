# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-14 by claude
- Issue: none
- Branch: `claude/docs-threat-model-lodestone`, docs only, from the owner's weekly
  status report (2026-12-07 to 12-14): decision 0035, the threat model of the Lodestone sources, stacked on 0034's branch; Proposed, the Why left
  for the owner. The PR waits on the owner.
- Done: #209, C5b (`auto` mode's bot side), the last change on `main`.
- Next: C5c, the `auto` switch and the counts on the FFXIV page, now
  C5b has merged, branch `claude/feat-lodestone-auto-page`. The owner tries
  maintenance events and the buttons live on the dev server meanwhile.
  F2 whenever the owner has tried the follow-ups section live.
- Open questions: whether to add the Guild Scheduled Events intent, so
  events deleted in Discord are counted at once (the plan's C5b entry);
  which `/collectionadmin` subcommands go dashboard-only (the roadmap's
  Later list); decision 0033's residual risks, 0034's open questions, and which of 0035's gaps to fix now that C5b has merged.
