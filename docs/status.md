# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-15 by claude
- Issue: none
- Branch: `claude/docs-dashboard-react-port-plan`: the plan for moving
  the dashboard's remaining Hono pages (landing, server list, reminders,
  Minecraft) and its bare address to `/app`, agreed with the owner
  (`docs/plans/dashboard-pages-to-app.md`), in the roadmap's Next up as
  item 5, with a Risks section for P0 and each port (PR #223). Docs
  only.
- Done: #221 (a cap of 20 Lodestone news posts a day per category), the
  last change on `main`.
- Next: P0 of that plan, the decision record with its threat model
  (decision 0037), then P0b, a development hostname, then P1, the
  style system. Track C's C-later (an
  event cover image, the Create event form pre-filled) is still open.
  The owner still tries maintenance events, the buttons and Automatic
  live, and F2 waits on the follow-ups section being tried live.
- Open questions: the free plan's number of Cloudflare Redirect Rules
  (for P0); how login's error pages work once the Hono pages go (P2);
  which `/collectionadmin` subcommands go dashboard-only; the order of
  0035's six follow-ups; whether 20 a day is the right Lodestone cap.
