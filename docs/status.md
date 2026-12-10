# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-automations-api`: R4 of
  `docs/plans/role-automations.md`: the Automations API
  (`dashboard/automationsApi.ts`, routes in `app.ts`), storage telling
  the page's topic and ending runs when steps change, at most 3 posts a
  run, `seedAutomations` from `index.ts`. Finished; the PR waits on
  review; the owner's calls are in.
- Done: #173, the runner, the last change on `main`.
- Next: R5, the page in `/app`: the list (switch, delete, pause
  reasons, runs under way), the editor (trigger, conditions, steps with
  waits in minutes, hours or days), the check-in and welcome templates,
  the stream route (`automationsTopic`, decision 0020), README's
  Features and the roadmap's Done entry. The editor offers no role
  steps until R6 (the runner pauses on them). From R4's review: a
  rebuild of the page after each change mustn't fetch the member for
  every viewer; the API's errors are `invalid`, `invalid-spec` (with
  `path`, `problem`), `unknown-role`, `role-not-yours`,
  `unusable-channel`, `duplicate`, `limit`, and 404 for a refused fresh
  check (as the notices channel). An automation with a post in a
  channel the admin can't view comes as `editable: false`, that step as
  `{ kind: 'post', hidden: true }`: the page shows it without its
  channel or message, offers its switch and delete, not its editor.
- Open questions: none.
