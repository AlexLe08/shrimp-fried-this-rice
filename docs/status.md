# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-16 by claude
- Issue: none
- Branch: `claude/chore-dev-hostname-script`: `scripts/dev-hostname.sh`
  starts the development hostname in one command (the owner's ask,
  2026-12-16, after sign-in worked through it): checks, then the bot
  (with `DASHBOARD_URL` set to the hostname, so `.env` keeps
  `http://127.0.0.1:8787`) and the preview, the tunnel once both answer, Ctrl-C stopping the
  tunnel first. Tried with fakes for the bot, preview and tunnel, not
  with the real ones.
- Done: #226 (`cloudflared` pinned in `mise.toml`); the owner set up
  the hostname and signed in through it (2026-12-16).
- Next: P1, the style system. P2 should redirect to `/app/`, with the
  slash: `vite preview` answers the bare `/app` with a "did you mean"
  page. Track C's C-later (an event cover image, the Create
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
