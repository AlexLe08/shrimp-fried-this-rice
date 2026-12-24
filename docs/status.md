# Status

Where the work in progress stands, so the next agent can pick it up.
The agent that just worked replaces the fields below in every commit
(see "Handoff between agents" in [`AGENTS.md`](../AGENTS.md)); Git keeps
the history. Plans live in [`roadmap.md`](roadmap.md).

- Updated: 2026-12-24 by claude
- Issue: none (task 1.5 of `docs/plans/refactor-after-ffxiv-page.md`,
  the refactor the owner asked for)
- Branch: `claude/fix-app-checks-streamed-data`. Done: `openLiveData`
  takes `isData` (data failing it is a failed stream; an unreadable
  `end` is not-found); new `isTrialMembers` and `isViewerPage`; the four
  pages pass their guard; `PageErrorBoundary` in `ui.tsx` around the
  page in `App.tsx`; tests (each checked to fail on the old code);
  README, the roadmap's Done entry and the plan's task. PR #266 open.
  Then, as the owner asked: unshowable data stops the page as `outdated`
  (no more fetches), and `LoadProblem` takes an optional heading, level
  1 in the boundary, which takes focus if the page dropped it; reviewed,
  its fixes made (Reload instead of a way home when stopped with nothing
  shown, Lodestone's line, wording true without an update). Next: the
  owner merges.
- Done: #265 (task 1.4, the follow-ups' due index) is merged.
- Next: the plan's task 1.6 (smaller fixes), then part 2.
- Open questions: whether to make `pr-title` a required check; whether
  the preview should apply `_headers`' policy (taken as yes in P4b, as recommended, until the
  owner says otherwise); which `/collectionadmin` subcommands go
  dashboard-only; the order of 0035's six follow-ups; whether 20 a day
  is the right Lodestone cap.
