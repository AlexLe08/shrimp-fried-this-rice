# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-28 by claude
- Issue: none (the owner's ask: write up 0044's setup, steps 1 to 5,
  the attended half of roadmap Next up item 8)
- Branch: `claude/docs-agents-macos-user`: decision 0047 (proposed,
  Why `TODO(Alex)`), agents as the Standard macOS user `agents-home` with
  their own clones; `docs/AGENT_USER_SETUP.md`; AGENTS.md's token source
  and who runs the dev bot and hostname; the roadmap's Done entries.
- Done: #286 merged (the ruleset, 0044's step 4); the owner finished
  step 5 on 2026-12-28.
- Next: the owner gives back the drive's four metadata items still
  showing as `agents-home`'s (`.Spotlight-V100`,
  `.DocumentRevisions-V100`, `.Trashes`, `.TemporaryItems`; the
  folders, `.fseventsd` and `use_pty` are done, 2026-12-28), adds the
  dotfiles' Phase 13, then writes 0047's Why and
  accepts it; then item 8's cloud
  half and the refactor's 2.9.
- Open questions: whether to set `disableClaudeAiConnectors` in
  `agents-home`'s `~/.claude/settings.json` (0047's threat model); whether quick-start-repo gets its own `CODEOWNERS`
  and ruleset change; whether to make `pr-title` a required check;
  whether the preview should apply `_headers`' policy (taken as yes in
  P4b, as recommended, until the owner says otherwise); which
  `/collectionadmin` subcommands go dashboard-only; the order of 0035's
  six follow-ups; whether 20 a day is the right Lodestone cap.
