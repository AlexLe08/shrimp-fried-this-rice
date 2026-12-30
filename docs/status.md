# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-30 by claude
- Issue: none (roadmap Next up item 8, Remote Control)
- Branch: `claude/docs-remote-control-full-login`: decision 0049
  (Why `TODO(Alex)`), `agents-home` on a full claude.ai login so its
  sessions use Remote Control and push to the owner's phone, connectors
  off in managed settings, trusted devices on; written from the owner's
  trial (2026-12-29 and 30). Also 0047's and 0048's status lines, the
  index row, `AGENT_USER_SETUP.md` (login, settings, checks), the
  roadmap's Done entry and item 8.
- Done: #288 merged (decision 0048), 2026-12-29.
- Next: the owner writes 0049's Why, then approves and merges this PR.
  The owner also deletes the commented `CLAUDE_CODE_OAUTH_TOKEN` line in
  `agents-home`'s `~/.zprofile.local` and revokes that setup-token, and
  watches trusted devices' re-sign-in over a few days. Then
  quick-start-repo's records and the refactor's 2.9; 0048's cloud steps
  wait until agents need to run with the Mac off.
- Open questions: whether to turn off the claude.ai account's synced
  plugins (`github`, `playwright`) for `agents-home` (0049); whether quick-start-repo gets its own `CODEOWNERS`
  and ruleset change; whether to make `pr-title` a required check;
  whether the preview should apply `_headers`' policy (taken as yes in
  P4b, as recommended, until the owner says otherwise); which
  `/collectionadmin` subcommands go dashboard-only; the order of 0035's
  six follow-ups; whether 20 a day is the right Lodestone cap.
