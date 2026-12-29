# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-29 by claude
- Issue: none (roadmap Next up item 8, the cloud half)
- Branch: `claude/docs-unattended-cloud-sessions`: decision 0048
  (accepted 2026-12-29, the owner's Why), unattended agents in Claude Code cloud
  sessions acting as the machine account through `/web-setup`, with a
  dev container as the fallback; its index row; roadmap item 8. PR
  #288, reviewed on Opus, its six findings fixed. A Later item for
  Playwright demo videos of `/app` pages (the owner's ask, 2026-12-29).
- Done: #287 merged (decision 0047, the attended half), 2026-12-28.
- Next: the owner approves and merges #288 (0048's Why revised from
  the owner's draft, at their OK); Remote Control of `agents-home`'s
  sessions, to discuss in a new session (roadmap item 8's last bullet,
  likely record 0049); then the read-only cloud
  session (0048's checks), the `SessionStart` hook and AGENTS.md's
  cloud section, each in its own PR; then quick-start-repo's records
  and the refactor's 2.9. The dotfiles' Phase 13 is still the owner's.
- Open questions: whether to set `disableClaudeAiConnectors` in
  `agents-home`'s `~/.claude/settings.json` (0047's threat model); whether quick-start-repo gets its own `CODEOWNERS`
  and ruleset change; whether to make `pr-title` a required check;
  whether the preview should apply `_headers`' policy (taken as yes in
  P4b, as recommended, until the owner says otherwise); which
  `/collectionadmin` subcommands go dashboard-only; the order of 0035's
  six follow-ups; whether 20 a day is the right Lodestone cap.
