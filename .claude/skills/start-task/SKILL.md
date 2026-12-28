---
name: start-task
description: Start the next task in this repository, from the cleanup after the last merge to the PR: read the handoff, clean up merged worktrees, check the task isn't blocked, make its worktree, plan the cut, build, check, open the PR, comment on each file and review it. Use when the owner says "start P11", "start the next roadmap task", "start C2 from docs/status.md" or names an issue to begin.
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
- If the dry run says it would stop a development hostname
  (`scripts/dev-hostname.sh`), tell the owner before `--apply`: the
  script stops it itself.
- It keeps any other worktree something still runs from, naming the
  process. Report those. Stopping one is the owner's call (ask, unless
  they asked you to stop leftover processes): it may be their own dev
  bot or a live session, and two processes on one token double every
  reminder (README's warning; AGENTS.md, Hard constraints). The script
  already looks for them, so there's no need for `ps` or `lsof`.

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
- Stacked on an open branch instead: the script branches only from
  `origin/main`, so run it, then `git reset --hard <base-branch>` in the
  new worktree before the first commit, and say so in the PR.

## 5. Plan, then build

- Say what you'll change and why, as the owner's preferences ask:
  - the realistic options, with one picked and the reason;
  - the cut: one behaviour with its bot side and its page together, or a
    first part useful on its own, with the plan saying so (AGENTS.md,
    Workflow);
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
- `scripts/pr-size.sh` (`scripts/pr-size.sh <base-branch>` when
  stacked, or it counts the base's lines too): past 600, the plan's
  reason is in the PR.
- The README sections the change touches (Features, Commands, Design
  notes, Project Structure, Testing, setup, Production Deployment) and the
  roadmap's Done entry, with its Next up or Later item moved, in this
  PR.
- `git push -u origin <branch>`, then `gh pr create`:
  - Use `.github/pull_request_template.md`, with a conventional-commit
    title.
  - `--label documentation` or `--label accessibility` where AGENTS.md's
    Labels say so; `pr-title.yml` adds the type's label. Never
    `deep-read`.
  - The Deploys line comes from the diff (AGENTS.md, Workflow, and the
    deploy job in `.github/workflows/ci.yml`). Anything outside `web/`
    but Markdown restarts the bot and re-registers commands. A change in
    `web/` publishes the site, only once the bot's part has succeeded.
    With both, the bot restarts first and the site publishes after, so
    say what users see in between. Name a changed command definition
    or a schema change, as the template asks.
  - The Not verified section names anything not tried against a live
    Discord server.
- The file comments (AGENTS.md, Workflow, Review). Re-read the diff,
  then post one comment on each changed file: what changed and why it
  had to change this way, a few sentences, split into short paragraphs
  when longer. Fix anything found that shouldn't be there.
- The `reviewer` subagent, given the worktree's path, the task and the PR
  number, with `model: opus` for a deep-read candidate (AGENTS.md,
  Workflow, Review; Sonnet otherwise). Fix what it finds, or say why not.
  Push, then rewrite the file comments the fixes made stale, and fill in
  the PR body's Review section: the model that reviewed, each finding,
  its severity, and what was done about it.
- Stop there: the owner merges and approves the deploy.
