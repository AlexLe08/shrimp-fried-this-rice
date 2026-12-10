# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-server-members-intent`: R1 of
  `docs/plans/role-automations.md` (decision 0027). The bot requests
  `GuildMembers` with `Partials.GuildMember`; a gateway close Discord
  won't let reconnect (a refused intent, 4014) logs the switches to turn
  on and shuts down with exit 0 (`core/gatewayClose.ts`, `index.ts`);
  comments that said the bot lacks the intent reworded; README and
  `ORACLE_CLOUD_DEPLOYMENT.md`. Code finished; not yet tried on the dev
  application (asks the owner before `npm run dev`).
- Done: #169, decisions 0026 to 0028 accepted and Markdown-only merges
  leaving the bot running, the last change on `main`.
- Next: try R1 on the dev application (the login with the intent, and
  when an onboarding pick arrives as a member update), then R2, the
  automations' spec and storage.
- Open questions: none.
