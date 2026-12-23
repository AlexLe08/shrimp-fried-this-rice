# 0041: PRs labelled as quick-start-repo labels them, by its workflow

Status: Accepted · 2026-12-22

## Context

The owner asked on 2026-12-22 for PRs to be labelled, so they can be
sorted later. #255 added a rule to `AGENTS.md`: the agent opening a PR
labels it by the title's type (`feat` enhancement, `fix` bug, `docs`
documentation, `deps` dependencies, and later `ci` ci), adds
documentation to a PR that also changes the instructions, a decision
record or a plan, and adds accessibility to one that changes keyboard or
screen-reader use. `deep-read`, the `agent:*` labels and the triage
labels stay the owner's.

The owner then asked for the same labelling in the quick-start-repo
template (quick-start-repo #7, with its decision 0008, proposed). That
template already had a `pr-title.yml` workflow: a Conventional Commits
check on the title, and a job labelling `feat`, `fix` and `!` for its
release notes. #7 extends that job to the other type labels, and leaves
documentation and accessibility to the agent. The owner then asked for
the workflow to be copied here, so this project doesn't drift from what
the template sets up.

| Option | Cost |
| --- | --- |
| **Copy the template's `pr-title.yml`, title check included** | A second workflow and a third-party action (`amannn/action-semantic-pull-request`, pinned by commit); kept in step with the template by hand |
| Keep the agents labelling by hand (#255's rule) | A PR opened by hand, or by an agent that forgets, goes unlabelled; this project differs from the template |
| Copy only the labelling job | Still differs from the template; nothing checks a title's type, though the label depends on it |

## Decision

`.github/workflows/pr-title.yml` is copied from quick-start-repo: it
checks the PR title's Conventional Commits type (this project's eight
types) and labels the PR by it, following the title when it's edited.
Agents add documentation and accessibility as #255's rule said; the
owner's labels stay the owner's. Neither job is a required check.

**Why:** As part of efforts to improve senior developer workflow, I've noticed a lack of label use, given we have a decent number of default labels that can be utilized to categorize PRs, including the deep read label I have for myself. After have it set up in this repository, I considered that this could also be beneficial as part of the quick start template for future projects.

## Threat model

The workflow runs on `pull_request`, never `pull_request_target`, so a
fork's PR runs with a read-only token, and the labelling job skips forks
and Dependabot. The labelling job's token may write issues and pull
requests in this repository, nothing else (`contents: read` for the
rest). Standard pieces: GitHub's `GITHUB_TOKEN` and its per-job
permissions, `gh`. Custom: the job's shell script.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| A crafted PR title running commands in the job | The title reaches the script only through `env:` and is only matched by `[[ =~ ]]`, never expanded into `run:` with `${{ }}` | A future edit that interpolates the title; the comment block and review are the guard |
| A fork's PR using the write token | `pull_request` gives forks a read-only token, and the job's `if:` skips them | None beyond GitHub's own token handling |
| A compromised third-party action | Pinned to a commit SHA, run in the read-only `pr-title` job only | A bad pinned commit would still run; Dependabot doesn't watch this project's actions |

## Consequences

- PRs can be filtered by kind on GitHub, with the same labels in every
  project made from the template.
- A title outside the eight types fails the `pr-title` check. It isn't
  required, so it doesn't block a merge, but it shows red on the PR.
- The job never takes documentation off, so it stays on a PR retitled
  from `docs:`; someone takes it off by hand.
- A change outside `web/` that isn't Markdown restarts the bot on deploy
  (AGENTS.md, Workflow), so a change to this workflow restarts it too,
  with nothing for users to see.
- The two copies drift unless a change to one is made in the other; the
  file's first comment says so. Nothing bumps the action's pinned commit
  here (no Dependabot configuration), so it moves when the template's
  does.
- Revisit when: quick-start-repo's `pr-title.yml` changes; a label kind
  stops matching how the owner sorts PRs; agents leave documentation or
  accessibility off often enough to mislead; or the title check should
  become required in the `main` ruleset.
