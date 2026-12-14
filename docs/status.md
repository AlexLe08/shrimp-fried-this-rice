# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-14 by claude
- Issue: none
- Branch: `claude/fix-lodestone-feed-limits`, the first follow-up of
  decision 0036 (proposed in #212): both Lodestone clients' answers read
  as they stream and refused past 1 MiB (`core/readCapped.ts`), the Atom
  feed reader scanning in linear time, the times reader unsure of a text
  over 50,000 characters. Tested, README and roadmap updated; reviewed
  (passed; its nits applied). The PR waits on the owner; merge it before
  C5c, which lets any admin turn `auto` on.
- Done: #209 (C5b) and #213 (the Guild Scheduled Events intent), the
  last changes on `main`.
- Next: C5c, the `auto` switch and the counts on the FFXIV page, branch
  `claude/feat-lodestone-auto-page`, in a fresh session. Decision 0036's
  other follow-ups (redirects, a host allowlist, a cap on new items per
  read) after. #210 to #212 (threat models 0034 to 0036) wait on the
  owner's Whys. F2 whenever the owner has tried the follow-ups section
  live.
- Open questions: which `/collectionadmin` subcommands go dashboard-only
  (the roadmap's Later list).
