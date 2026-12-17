# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-16 by claude
- Issue: none
- Branch: `claude/feat-style-system`: P1a, the style system
  (`web/src/app.css`'s custom properties, light and dark, and
  `web/src/ui.tsx`'s `Button`, `Notice`, `PageSection`, `Field`),
  applied to the Settings and FFXIV pages and the shell's Reload.
  `scripts/check.sh` passes; looked at locally with faked API answers
  in both schemes, wide and on a phone, not on the development
  hostname (nor the pages not yet moved, which the global rules
  reach). PR #228, open: the owner looks at it there before merging.
- Done: #227 (`scripts/dev-hostname.sh`).
- Next: P1b, Automations, Collections, a collection and the Catalog onto
  the components, the danger form on their delete and take-out
  confirmations, and the components the plan's P1 entry lists for it
  (the owner's call, 2026-12-16: the aim is a consistent layout, the
  look comes from a later redesign). Then P2, which should redirect to `/app/`, with the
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
