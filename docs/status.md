# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-16 by claude
- Issue: none
- Branch: `claude/chore-cloudflared-with-mise`: `cloudflared` for the
  development hostname is installed through mise, pinned in `mise.toml`
  (the owner's ask, 2026-12-16), rather than with Homebrew for the whole
  Mac; section 15's step 1 says how.
- Done: #225 (P0b, the development hostname), the last change on
  `main`.
- Next: the owner follows section 15 (stopping if any step asks for a
  payment method) and tries sign-in through the hostname; then P1, the
  style system. Track C's C-later (an event cover image, the Create
  event form pre-filled) is still open. The owner still tries
  maintenance events, the buttons and Automatic live, and F2 waits on
  the follow-ups section being tried live.
- Open questions: whether the hostname should be `shrimp-dev` (the
  owner's choice; `DEV_HOSTNAME` in `web/vite.config.ts`); whether the
  preview should apply `_headers`' policy (P4's per-path image entry
  can't be tried there otherwise); the free plan's number of Cloudflare
  Redirect Rules (for P2); how login's error pages work once the Hono
  pages go (P2); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
