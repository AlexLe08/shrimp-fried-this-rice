# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-automations-page`: R5a of
  `docs/plans/role-automations.md`: the stream route
  (`/api/servers/:guildId/automations/events`), and `/app`'s
  Automations page to read, switch and delete them
  (`web/src/automations.ts`, `AutomationsPage.tsx`), reached by its
  address. Finished; the PR waits on review.
- Done: #174, the Automations API, the last change on `main`.
- Next: R5b: the editor (name; trigger; conditions; steps: wait with a
  unit picker of minutes, hours or days, check, post with a channel
  from `channels` and the placeholders explained) for new and
  `editable` automations, the check-in and welcome templates, errors
  named from the API (`invalid-spec`'s `path`, `unknown-role`,
  `role-not-yours`, `unusable-channel`, `duplicate`, `limit`); then
  `automations` in the server summary's `pages` (admin) and the
  navigation's link; README's Features and the roadmap's Done entry.
  The editor offers no role steps until R6.
- Open questions: none.
