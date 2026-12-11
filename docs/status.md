# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-11 by claude
- Issue: none
- Branch: `claude/refactor-channel-choices`, PR 3 of the refactor
  after automations (the owner, 2026-12-11), stacked on PR 4
  (`claude/refactor-web-request-helper`, #181, on #180, on #179): the
  channels an admin may choose, in `core/postChannels.ts`. Finished;
  the PR waits on review.
- Done: #178, the last change on `main`.
- Next: PR 5 of the series, the automations routes out of
  `dashboard/app.ts`. Then three settings moved onto the server settings
  page (the owner, 2026-12-11): who sees usernames on the collections
  page, `/recruit config`'s channel and role, and `/reminder master`.
- Open questions: none.
