# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-15 by claude
- Issue: none
- Branch: `claude/docs-dashboard-pages-to-app-record`: P0 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038 (proposed) with its threat model: the remaining Hono
  pages and the bare address move to `/app`, and P0b's development
  hostname. Docs only; deploys nothing.
- Done: #223 (the plan), the last change on `main`.
- Next: the owner writes 0038's Why and accepts it (then 0009's and
  0019's statuses say "superseded in part by 0038"). P0b and P1 change
  no route and needn't wait for it; P0b first checks a second tunnel
  asks for no payment details. Track C's C-later can go alongside.
- Open questions: in 0038, no Cloudflare Access for the development
  hostname, as Zero Trust's Free plan asks for payment details (the
  owner may know a way round it); whether the Redirect Rule answers
  while the bot is down (to try in P2); the order of 0035's
  follow-ups; whether 20 Lodestone posts a day is the right cap.
