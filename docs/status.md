# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-17 by claude
- Issue: none (the owner's report: "Too many requests" after clicking
  through a server's `/app` pages)
- Branch: `claude/fix-dashboard-read-rate-limit`: each account 120
  reads a minute and 30 of what asks Discord afresh (writes and the
  `asksDiscord` reads), each address 240 (was 60); decision 0039 drafted,
  its Why written by the owner; 0020, 0034 and 0038 marked superseded in
  part.
  The reviewer's two passes asked for the Discord-asking reads' budget
  (seven reads, the automations' and Lodestone streams' openings
  included), the record and the marks, all done; PR open. Then, at the
  owner's ask (2026-12-18): a test that every GET route fetching the
  member is one of the marked seven, 0039's other options, and
  client-side navigation on the Later list.
- Done: P5 is merged (#238) and deployed; the owner confirmed the
  Minecraft servers page works.
- Next: the owner merges this fix; then P6, pairing. Track C's C-later
  (an event cover image, the Create event form pre-filled) is still
  open. The owner still tries maintenance events, the buttons and
  Automatic live, and F2 waits on the follow-ups section being tried
  live.
- Open questions: whether the
  preview should apply `_headers`' policy (taken as yes in P4b, as
  recommended, until the owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
