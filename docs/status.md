# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-16 by claude
- Issue: none
- Branch: `claude/feat-style-system-pages`: P1b, stacked on
  `claude/feat-style-system` (PR #228, P1a, which the owner looked at
  on the development hostname): `ui.tsx`'s layout components
  (`ButtonRow`, `FormOutcome`, `LoadProblem`, `StatusLines`,
  `PageHeader`, `Hint`, `ChoiceList`, `VisuallyHidden`,
  `ConnectionStatus`) on Settings, FFXIV and Automations. PR #229,
  open, based on #228's branch.
  `scripts/check.sh` passes. Only FFXIV looked at, locally with faked
  answers: Settings and Automations (its button rows, the danger
  Delete) not yet in a browser, nor anything on the development
  hostname.
- Done: #227 (`scripts/dev-hostname.sh`).
- Next: P1c, Collections, a collection and the Catalog onto the
  components (stacked on P1b), the danger form on their delete and
  take-out confirmations. Then P2, which should redirect to `/app/`, with the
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
