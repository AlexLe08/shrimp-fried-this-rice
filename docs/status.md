# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-15 by claude
- Issue: none
- Branch: `claude/fix-lodestone-link-hosts`, stacked on
  `claude/fix-lodestone-redirects` (#219): Lodestone posts linking off
  `finalfantasyxiv.com` left out, images elsewhere dropped, summaries'
  Markdown escaped (decision 0036's host allowlist), with tests, the
  README's Design notes and the roadmap. Restarts the bot.
- Done: #218, decision 0037 (PRs sized by what can ship), the last
  change on `main`; #219 (redirects refused) waits on the owner.
- Next: 0036's last gap, a cap on new items (and events) per read. Then
  Track C's C-later (an event cover image from the post's image; the
  times reader's guess pre-filling the button's form). The owner still
  tries maintenance events, the buttons and Automatic live. F2 whenever
  the owner has tried the follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list); the order of 0035's six follow-ups.
