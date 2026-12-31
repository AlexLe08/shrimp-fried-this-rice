# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-30 by claude
- Issue: none (roadmap Next up item 8, Remote Control)
- Branch: `claude/docs-remote-control-full-login`: decision 0049
  (the owner's Why, 2026-12-30), `agents-home` on a full claude.ai login so its
  sessions use Remote Control and push to the owner's phone, connectors
  off in managed settings, trusted devices on; written from the owner's
  trial (2026-12-29 and 30). Also 0047's and 0048's status lines, the
  index row, `AGENT_USER_SETUP.md` (login, settings, checks), the
  roadmap's Done entry and item 8. PR #290, reviewed on Opus: five
  should-fix and four nits, all fixed.
- Done: #288 merged (decision 0048), 2026-12-29.
- Next: the owner approves and merges #290 (0049's Why may be revised
  from the owner's text, at their OK).
  The owner also deletes the commented `CLAUDE_CODE_OAUTH_TOKEN` line in
  `agents-home`'s `~/.zprofile.local` and revokes that setup-token, and
  watches trusted devices' re-sign-in over a few days. Then
  quick-start-repo's records and the refactor's 2.9; 0048's cloud steps
  wait until agents need to run with the Mac off.
- Open questions: whether to turn off the account's synced plugins and
  servers (`github`, `playwright`, `easel`, `claude-artifacts`,
  `claude-code-remote`) for `agents-home`, and disconnect unused
  connectors at claude.ai (0049: the managed setting doesn't bind the
  login itself); whether that login alone can steer the owner's
  Remote Control sessions (unchecked); whether quick-start-repo gets its own `CODEOWNERS`
  and ruleset change; whether to make `pr-title` a required check;
  whether the preview should apply `_headers`' policy (taken as yes in
  P4b, as recommended, until the owner says otherwise); which
  `/collectionadmin` subcommands go dashboard-only; the order of 0035's
  six follow-ups; whether 20 a day is the right Lodestone cap.
