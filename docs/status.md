# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-automations-role-steps`: R6 of
  `docs/plans/role-automations.md`, one PR (the owner's call). Done so
  far, the bot's side: migration 12 (runs' `depth`), the runner's
  `add_roles`/`remove_roles` (`guild.members.addRole`/`removeRole`, the
  automation's name as the audit log reason), the bot-caused marker
  (`src/automations/botChanges.ts`) read by member events for the
  checkbox and depth (past 3 dropped, logged), the loop check on save
  (`src/automations/loops.ts`, every automation of the server, switched
  off too: the owner's call), and `botCanGive`/`botManagesRoles` on the
  API's page.
- Done: #176, the editor and templates, the last change on `main`.
- Next: the page: role steps in the editor (`web/src/automationDraft.ts`,
  `AutomationEditor.tsx`), the "this bot's changes" checkbox shown, the
  warnings where the bot can't give a role, the `loop` error, the join
  role template; then README, the roadmap's Done entry, the plan's step
  7 marked built; reviewer; PR.
- Open questions: none.
