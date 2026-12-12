# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-11 by claude
- Issue: none
- Branch: `claude/feat-usernames-by-tiers`: who sees usernames on the
  collections page follows the admin and moderator tiers, the owner's
  setting, page, routes and tables gone (decision 0029, proposed; its
  Why is the owner's). Finished; the PR waits on review.
- Done: #184, the refactor series' last, the last change on `main`.
- Next: Lodestone news (Track C) on an FFXIV page in `/app`, using the
  automations' code where that's simple; the paths go to the owner
  first (roadmap's Next up, item 4).
- Open questions: none. Before #188 deploys, the owner checks the latest
  off-VM copy of `bot.db` for servers with chosen usernames roles or
  Manage Server allowed (decision 0029's Consequences).
