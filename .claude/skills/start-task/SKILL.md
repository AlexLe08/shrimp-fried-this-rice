---
name: start-task
description: Start the next task in this repository, from the cleanup after the last merge to the PR: read the handoff, clean up merged worktrees, check the task isn't blocked, make its worktree, plan the cut, build, check, review and open the PR. Use when the owner says "start P11", "start the next roadmap task", "start C2 from docs/status.md" or names an issue to begin.
argument-hint: "[roadmap item, plan step or issue, e.g. P11 or #250]"
---

# Start a task

The task is `$ARGUMENTS`; with none, the first item in `docs/status.md`'s
Next. AGENTS.md is the rulebook: this is the order the owner's sessions
already follow, so each step points at the rule instead of repeating it.
Where this and AGENTS.md differ, AGENTS.md wins; say so.

## 1. Read where things stand

- `docs/status.md`, then the task's entry in `docs/roadmap.md` and in its
  plan (`docs/plans/*.md`), or the issue (`gh issue view <n>`).
- `status.md` is often a PR behind: its Branch may name one that has
  since merged. Check with
  `gh pr list --state all --head <branch> --json number,state,mergedAt`
  and say what you corrected.
- The decision records the task touches (`docs/decisions/README.md`'s
  index). If it adds or widens who may do what, secrets, the bot's
  permissions or intents, or outside input, find the record whose Threat
  model covers it, or plan one (decision 0037).

## 2. Clean up after the last merge

- `scripts/cleanup-merged.sh`, a dry run, then `--apply` once the list
  holds only merged branches. Run it from the main checkout or a
  worktree, never one it should remove (it skips the one it is called
  from).
- It keeps a worktree something still runs from, naming the process.
  Report those and stop one only if the owner asked you to stop
  leftover processes, or asks now. It may be the owner's own dev bot or a
  live session, and two processes on one token double every reminder.
- Don't use `ps`, `lsof` or `kill` to look for anything more. The script
  already does that.

## 3. Check the task is unblocked

- Every step the plan says comes first has merged (`gh pr list --state
  merged --search <id>` or the roadmap's Done). If one is still open,
  say so and offer to stack on its branch (AGENTS.md, Workflow) rather
  than start from `main`.
- List anything that could ship in the same PR without breaking
  decision 0037's one-behaviour rule, but don't add it unless the owner
  asks.

## 4. Make the worktree

- Branch: `claude/<type>-<what-in-kebab-case>`, the type matching the
  PR title's (AGENTS.md, Workflow).
- `scripts/new-worktree.sh <branch>`, then EnterWorktree with the path it
  prints. From then on run git only inside it.

## 5. Plan, then build

- Say what you'll change and why, as the owner's preferences ask:
  - the realistic options, with one picked and the reason;
  - the cut, one behaviour with its bot side and its page together;
  - a size estimate in production lines. Past 600, the plan says why it
    can't be thinner.
- Then start, unless a choice is the owner's: a new dependency, a schema
  change that isn't additive, a record's Why. Ask about those and keep
  working on the rest.
- Update `docs/status.md` in every commit (AGENTS.md, Handoff). Stage
  only your own files: the owner edits worktrees too.

## 6. Finish

- `scripts/check.sh` passes. Read its exit status
  (`scripts/check.sh; echo $?`), not the last line of a pipe: a piped
  `tail` returns 0 even when a step failed.
- `scripts/pr-size.sh`: past 600, the plan's reason is in the PR.
- README (Features, Commands, Design notes, Project Structure) and the
  roadmap's Done entry, with its Next up or Later item moved, in this
  PR.
- The `reviewer` subagent, given the worktree's path and the task. Fix
  what it finds, or say why not, before the PR.
- `git push -u origin <branch>`, then `gh pr create`:
  - Use `.github/pull_request_template.md`, with a conventional-commit
    title.
  - The Deploys line comes from the diff. Anything outside `web/` but
    Markdown restarts the bot and re-registers commands. A change in
    `web/` publishes the site. With both, the bot restarts first and the
    site publishes after, so say what users see in between.
  - The Not verified section names anything not tried against a live
    Discord server.
- Stop there: the owner merges and approves the deploy.
