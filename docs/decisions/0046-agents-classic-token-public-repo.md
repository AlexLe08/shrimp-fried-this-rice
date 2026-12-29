# 0046: The agents' token is a classic one with only `public_repo`

Status: Accepted · 2026-12-28; superseded in part by [0047](0047-agents-as-a-standard-macos-user-with-their-own-clones.md) (`GH_TOKEN` from the agents' user's `~/.zprofile.local`, not `settings.local.json`)

## Context

[0044](0044-agents-github-account-that-cannot-merge.md)'s setup step 2
gives the machine account a fine-grained token for this repository and
quick-start-repo. Setting it up on 2026-12-27, that turned out not to
work: both repositories belong to the owner's personal account, and the
machine account is only a collaborator on them. A fine-grained token
"is limited to access resources owned by a single user or
organization", and GitHub lists contributing "to repositories where the
user is an outside or repository collaborator" among the gaps it hasn't
closed
([managing personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)).
The machine account owns nothing, so there was no repository to pick.

The owner made a classic token instead, as the machine account
(`AlexLe08-dev`), with only the `public_repo` scope and a 90-day expiry.
A test in the owner's own terminal showed `push: true, admin: false` on
both repositories. `gh auth login` refuses that token: it wants `repo`,
`read:org` and `gist` ([gh manual](https://cli.github.com/manual/gh_auth_login)).
Passed as `GH_TOKEN` (step 3), `gh` uses it without that check. In a
Claude Code session, `gh api user` then answers `AlexLe08-dev`, and
after `gh auth setup-git` git asks only `gh` for github.com, not the
keychain.

Step 3 also planned for `scripts/setup-worktree.sh` to copy
`.claude/settings.local.json` into each worktree. A session started in a
worktree that had no copy of the file still had `GH_TOKEN`
(2026-12-27): Claude Code reads the main checkout's local settings
there, so the copy isn't needed.

| Option | Cost |
| --- | --- |
| **A classic token with only `public_repo`, passed as `GH_TOKEN`** | Not limited to two repositories: it acts as the machine account on every public repository; `gh auth login` won't take it |
| Move both repositories into a free organization, so a fine-grained token can name them | Every place that names the old owner (the VM's remote, Cloudflare's project, the deploy's secrets and environment, quick-start-repo's links) to move and check; a large change to the deploy path for a token |
| A GitHub App installed on the two repositories | A private key to keep, and a script to mint hour-long tokens for every agent: new tooling and a new secret |
| A classic token with `repo` | Private repositories too (the machine account has none, but would on any invite), for `gh auth login`'s sake only |

## Decision

The machine account's token is classic, with only `public_repo`: no
`workflow`, `gist`, `read:org`, `delete_repo` or `admin:*` scope, and an
expiry of at most 90 days. It reaches agents as `GH_TOKEN` in the main
checkout's `.claude/settings.local.json` (`env`; gitignored), not
through `gh auth login`. `scripts/setup-worktree.sh` stays as it is.
Everything else in 0044 stands: the Write role, the ruleset and
`CODEOWNERS` (steps 1 and 4), `gh auth setup-git` (step 3), and agents
as a separate macOS user (step 5), whose `~/.zprofile` then exports
`GH_TOKEN` instead.

Without `workflow`, GitHub refuses a push that adds or changes a file
in `.github/workflows/` (unless the same file, path and contents, is
already on another branch;
[scopes for OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)),
as 0044 meant the missing Workflows permission to.

**Why:** As part of efforts to include a multi-agent workflow to this project, a classic token is used to learn and observe the results of this new workflow. Moving the repos to an organization or running a GitHub App costs more than it's worth until the workflow has proven itself. Best practice states to only give permissions that it needs for its job, and `public_repo` is the narrowest classic scope that does the job. What it allows beyond that is in the threat model.

## Threat model

This replaces only 0044's threats about the token; the rest of its
threat model stands. Standard pieces: GitHub's classic token scopes,
collaborator roles and token expiry. Custom: `GH_TOKEN` through
`settings.local.json`'s `env`, and `gh auth setup-git` putting `gh`
ahead of the keychain's helper for github.com.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| The token used on repositories other than these two (issues, comments, PRs or forks under the machine account, by an agent misled by text it read) | `public_repo` writes only where the account may: it is a collaborator on these two repositories alone, and owns none today | Anywhere public, it can open issues and PRs, comment, fork and star as the machine account, and create public repositories under it, which the owner answers for under GitHub's terms |
| The token leaking | Kept out of Git (`settings.local.json` is gitignored), 90-day expiry, revocable on the machine account's token page | Every process an agent starts inherits `GH_TOKEN` (`npm ci`'s install scripts, tests, the dev bot), as 0044 accepted; until it expires or is revoked: push to branches, PRs and issues on these two repositories, and the above anywhere public |
| An agent changing a workflow so a branch runs with the repository's secrets | No `workflow` scope: the push is refused | A workflow file already on another branch can be pushed unchanged |
| A wider scope added later (`repo`, `workflow`) | 0044's step 2 and this record name the scopes; the owner makes the token | Nothing checks the token's scopes; GitHub shows them in the `X-OAuth-Scopes` header of any API answer |
| A repository made private | Not a threat: the token then can't reach it, and agents stop | Agents can't push until a new token with `repo` |

## Consequences

- Agents push, open PRs and issues, and comment as `AlexLe08-dev` on
  both repositories. Their commits still show the `user.name` and
  `user.email` git has; only step 5's user can set those to the machine
  account's.
- `gh` commands that need `read:org` or `gist` fail for agents.
  `gh pr edit` is one (its GraphQL query reads teams; seen on #285), so
  an agent changes a PR's title or body through REST instead:
  `gh api -X PATCH repos/{owner}/{repo}/pulls/<n> -F body=@<file>`.
  `gh pr create`, `gh pr view`, `gh pr checks` and `gh api` work.
- Agents can't change `.github/workflows/`; those PRs are the owner's
  (as in 0044).
- It doesn't scale past public repositories, or to agents that need
  only one of the two: the scope can't be narrowed by repository.
- One expiry to renew, every 90 days or sooner; agents stop pushing when
  it lapses.
- Revisit when: GitHub lets fine-grained tokens reach repositories where
  the user is a collaborator; either repository becomes private; the
  repositories move to an organization; or a session in a worktree
  doesn't see `GH_TOKEN`.
