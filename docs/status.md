# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-automations-editor`: R5b of
  `docs/plans/role-automations.md`: the editor and templates
  (`web/src/AutomationEditor.tsx`, `automationDraft.ts`), saving
  (`automations.ts`), the page's New automation and Edit, and the
  navigation's link (`automations` in the server summary). README's
  Features. Finished; the PR waits on review.
- Done: #175, the page to read and switch automations, the last change
  on `main`.
- Next: try the check-in on the dev application (a short wait in
  minutes); then R6, role steps: `add_roles` and `remove_roles` in the
  runner (Manage Roles, the bot's place in the hierarchy), the
  bot-caused marker and depth guard, the loop check on save, the
  page's `botCanGive` and its "this bot's own changes" checkbox (the
  check-in template saved it ticked, unseen until then: existing
  check-ins show it so), the join role template.
- Open questions: none.
