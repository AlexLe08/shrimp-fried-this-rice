# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-30 by claude
- Issue: none (roadmap Next up item 7, refactor task 2.9)
- Branch: `claude/refactor-app-live-and-pickers`: `/app`'s live
  sections on `useLiveData` (with `liveStatusText`), `ChannelSelect`,
  `RoleSelect`, `pingLines` and `isChannelChoice` shared, and
  `useConfirmFocus` for four confirmations; no behaviour change, every
  existing test unchanged. README's Project Structure, the plan's 2.9
  and the roadmap's item 7 updated.
- Done: #290 merged (decision 0049), 2026-12-30.
- Next: PR #291's file comments and the reviewer, then the owner's merge; then 2.10
  (split `LodestoneSection`) and 2.11. quick-start-repo's records
  (item 8) are still waiting.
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
