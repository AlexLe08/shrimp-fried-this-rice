# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-14 by claude
- Issue: none
- Branch: `claude/feat-scheduled-events-intent`, based on
  `claude/feat-lodestone-auto-events` (#209, C5b, not merged yet): the
  Guild Scheduled Events intent with its partial (`core/clientOptions.ts`),
  `ffxiv/events/guildScheduledEventDelete.ts` marking the bot's events
  dismissed as they're deleted, and a post's leftover Fix times and
  Remove event putting its Create event button back. Decision 0033
  proposed (its Why for the owner). README, roadmap and plan updated.
  Reviewed (Fix times answering within 3 s, no button back on a post
  with a member's event, a deletion after the end not counted). The PR
  is based on #209's branch.
- Done: #208, C5a, the last change on `main`; #209, C5b, waits on the
  owner.
- Next: C5c, the `auto` switch and the counts on the FFXIV page, once
  C5b merges, branch `claude/feat-lodestone-auto-page`. The owner tries
  maintenance events and the buttons live on the dev server meanwhile.
  F2 whenever the owner has tried the follow-ups section live.
- Open questions: decision 0033's Why (the owner's); which
  `/collectionadmin` subcommands go dashboard-only (the roadmap's Later
  list).
