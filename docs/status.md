# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-10 by claude
- Issue: none
- Branch: `claude/feat-automations-member-events`: R3a of
  `docs/plans/role-automations.md`: member events start runs (migration
  11: watched roles, holders, members in screening, runs;
  `memberEvents.ts`, `discordMembers.ts`, `conditions.ts`, six event
  files). Nothing carries runs out or creates automations yet. Finished;
  the PR waits on review.
- Done: #171, the automation spec and storage, the last change on
  `main`.
- Next: R3b, the runner: runs due (`automation_runs.due_at`) carried
  through `wait`, `check` (`conditions.ts`, on the member fetched
  fresh) and `post`, the due check in `ready.ts`'s list, refusals
  pausing the automation (`pauseAutomation`), a member gone or a step
  index past the spec's end (edited since) ending the run. From R2's
  review: a `post` fills its placeholders, then must still fit
  Discord's 2000 characters (cut, or pause); channels are resolved
  through the automation's own server (`guild.channels`, never
  `client.channels`), and R4 checks each channel and role belongs to
  the server, refuses @everyone as a role, and seeds a newly watched
  role on save (fetch the members, then `catchUpServer`);
  `pauseAutomation` and `pauseAutomationsUsingRole` tell
  the page's stream themselves once R4 gives automations a topic
  (decision 0020).
- Open questions: none.
