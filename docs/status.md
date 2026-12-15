# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-15 by claude
- Issue: none
- Branch: `claude/fix-lodestone-news-cap`, stacked on
  `claude/fix-lodestone-link-hosts` (#220, itself on #219): at most 10
  posts a day count as news per category of a locale, the rest recorded
  without posting (decision 0036's last follow-up), with tests, the
  README's Design notes and the roadmap. Restarts the bot.
- Done: #218, decision 0037, the last change on `main`; #219 (redirects
  refused) and #220 (links kept to the Lodestone's hosts) wait on the
  owner.
- Next: Track C's C-later, each its own PR: an event cover image from
  the post's image, then the times reader's guess pre-filling the
  Create event button's form. The owner still tries maintenance events,
  the buttons and Automatic live. F2 whenever the owner has tried the
  follow-ups section live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list); the order of 0035's six follow-ups; whether
  10 a day is the right cap (the owner's call).
