# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-16 by claude
- Issue: none
- Branch: `claude/refactor-css-layers`: `app.css` split by layer into
  `web/src/styles/` (tokens, base, components, pages), stacked on
  `claude/feat-style-system-collections` (PR #230, P1c), which is on
  #229 (P1b). The same declarations as before, compared rule by rule;
  `scripts/check.sh` passes. PR open (see the PR list); the reviewer
  found the cascade unchanged.
- Done: #228 (P1a, the style system on Settings and FFXIV).
- Next: P1 is done once #229, #230 and this merge, in that order. Then P2, which should redirect to `/app/`, with the
  slash: `vite preview` answers the bare `/app` with a "did you mean"
  page. Track C's C-later (an event cover image, the Create
  event form pre-filled) is still open. The owner still tries
  maintenance events, the buttons and Automatic live, and F2 waits on
  the follow-ups section being tried live.
- Open questions: whether the
  preview should apply `_headers`' policy (P4's per-path image entry
  can't be tried there otherwise); the free plan's number of Cloudflare
  Redirect Rules (for P2); how login's error pages work once the Hono
  pages go (P2); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
