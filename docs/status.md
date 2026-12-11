# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-11 by claude
- Issue: none
- Branch: `claude/feat-usernames-on-settings-page`, the first of the
  three settings moved onto the server settings page (the owner,
  2026-12-11), stacked on the refactor's PR 5
  (`claude/refactor-automations-routes`, #184): who sees usernames as
  the owner's section, with decision 0030 (proposed; its Why is the
  owner's) covering all three. Finished; the PR waits on review.
- Done: #178, the last change on `main`.
- Next: the other two settings of decision 0030, each its own PR
  stacked on this one: trial member follow-ups (`/recruit config`'s
  channel, role and days) and the reminders' switch (`/reminder
  master`), as sections for admins, the commands kept.
- Open questions: decision 0030's Why, and whether `/recruit config`
  and `/reminder master` go once the page has them (the owner's).
