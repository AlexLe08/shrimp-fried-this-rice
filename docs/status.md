# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-14 by claude
- Issue: none
- Branch: `claude/feat-lodestone-auto-events`, C5b of
  `docs/plans/ffxiv-page.md` (its C5b brief): migration 17
  (`news_events.corrected`, origin `auto`), `ffxiv/lodestone/autoEvents.ts`
  and the poller asking the Atom feed once per feed per read when an
  `auto` server is owed a dated announcement, and the Fix times and
  Remove event buttons (`eventButton.ts`, routed in
  `ffxiv/events/interactionCreate.ts`), done and tested. Still to do: the
  route accepting `auto` and the section's counts, docs, review, PR.
- Done: #208, C5a (reading an announcement's times from its post), the
  last change on `main`.
- Next: finish C5b as above; then C5c, the switch and counts on the
  page. The owner tries maintenance events and the button live on the
  dev server meanwhile. F2 whenever the owner has tried the follow-ups
  section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list).
