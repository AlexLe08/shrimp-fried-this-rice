# 0044: Agents on their own GitHub account, which can't merge or approve

Status: Accepted · 2026-12-27; superseded in part by [0046](0046-agents-classic-token-public-repo.md) (a classic `public_repo` token instead of a fine-grained one; no copy of `settings.local.json` into worktrees) and by [0047](0047-agents-as-a-standard-macos-user-with-their-own-clones.md) (step 5: the agents' user has its own clones, not the drive shared by both)

## Context

Agents use the owner's own `gh` login. Claude Code's deny list keeps
them from merging and from posting reviews: `gh pr merge`,
`gh pr review`, and since #282 the same through `gh api`
(`*pulls/*/merge*`, `*pulls/*/reviews*`, `graphql*`). But deny rules
match a command as written. A script, `sh -c`, or `curl` with
`gh auth token` gets past them. Claude Code's docs call them a
convenience layer, not a security boundary
([permissions](https://code.claude.com/docs/en/permissions)). The agent
that wrote #282 had posted every file comment from a Python script
calling `gh api`, which no Bash rule saw. The token can do anything the
owner can, so only GitHub can refuse for good.

What protects production today: a merge into `main` still waits for the
owner's approval of the `production` environment before it deploys. So
the worst case is a merge the owner reverts, not a bad deploy.

The owner asked on 2026-12-26 to close the gap.

| Option | Cost |
| --- | --- |
| **A machine account for agents, with write access; the `main` ruleset requires one approving review, the owner on its bypass list** | One more account and token to keep; the owner approves each agent PR before merging (and Dependabot's) |
| More deny rules, or a `PreToolUse` hook scanning each command | Still matches text: a script saved in one step and run in the next gets past it; more tooling to maintain |
| Keep the owner's login (as now) | The gap stays; the deploy approval is the only hard stop |

GitHub's terms allow one free machine account besides a person's own,
made by that person, who answers for it, and used only for automated
tasks
([Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service)).
Required approvals in a ruleset are free on a public repository.

## Decision

Agents work as a machine account. It gets the repository's Write role,
not Admin. The `main` ruleset also requires one approving review from a
code owner, with approval of the most recent push, and `CODEOWNERS`
names only the owner (`* @AlexLe08`), so no one else's approval counts,
the machine account's included. Its bypass list holds only the
repository admin role (the owner), for PRs the owner opens by hand. An
agent opens a PR as the machine account; the owner approves it and
merges (the machine account could also merge it once approved, which
is harmless).

Setting it up is the owner's (agents can't create accounts, and
`gh ruleset` is denied):

1. Create the machine account, with its own email, and invite it as a
   collaborator with Write.
2. On that account, make a fine-grained token for this repository and
   quick-start-repo, with an expiry: Contents, Pull requests and Issues
   read and write, Metadata read; no Administration, Secrets,
   Environments or Workflows. Without Workflows, GitHub refuses a push
   that changes `.github/workflows/`, on purpose: a branch's workflow
   runs with the repository's secrets outside environments and its own
   `GITHUB_TOKEN`. Keep "Allow GitHub Actions to create and approve pull
   requests" off in the repository's settings, so no workflow can
   approve either.
3. Give it to agents only: `GH_TOKEN` in `.claude/settings.local.json`'s
   `env` (gitignored), so the owner's own `gh` keeps the owner's login;
   `scripts/setup-worktree.sh` copies that file into each worktree as it
   does `.env` (a change in the follow-up PR; check that a session in a
   worktree sees the token). Git's credential helper on this machine is
   the macOS keychain (Homebrew's system `gitconfig`), which holds the
   owner's login, so run `gh auth setup-git` too: git then asks `gh`,
   which uses `GH_TOKEN` first. A test push should show the machine
   account as its pusher.
4. In the `main` ruleset: require one approval, review from code owners
   and approval of the most recent push, with Repository admin on the
   bypass list; add `.github/CODEOWNERS` with `* @AlexLe08` (a change to
   it then needs the owner's approval too).
5. Close the owner's own login to agents (see the threat model): run
   agents as a separate macOS user, which has none of the owner's `gh`
   or keychain logins. No desktop login is needed: `sudo -iu <user>` in
   a Terminal tab, then `claude`, while the owner stays logged in. That
   user needs its own Claude Code login and `~/.claude`, and the repo's
   drive readable and writable by both. Claude Code's own sandbox was
   tested on 2026-12-26 and doesn't do it: with `denyRead` on
   `~/.config/gh`, a sandboxed command couldn't read `gh`'s files or get
   its token through `gh`, but still read the owner's GitHub credentials
   from the macOS keychain, through `git credential-osxkeychain` and
   `security find-generic-password`. Its docs say as much: the keychain
   isn't covered, and the sandbox "isn't a security boundary". A
   container (Docker) would also do it, at the cost of a Linux build of
   the project's native modules and forwarded ports. Short of step 5, an
   agent that drops `GH_TOKEN` reaches the owner's login, and this
   record stops only the machine account's token.
6. Then a PR changes `AGENTS.md`: the PR's opener is the machine account,
   and the reviewer's "comments by the PR's opener" means it.

**Why:** Separating the agents from my main account should help enforce the deny ruleset in this project as well as help mitigate cases where the agent does unintended actions in my name. 

## Threat model

Assets: `main` (it deploys once the owner approves) and the repository's
settings. Actors: an agent acting wrongly through confusion or a prompt
injected by text it reads (an issue, a comment, a fetched page). The
trust boundary moves from the agent's instructions to GitHub's
permissions. Standard pieces: GitHub's roles, rulesets and fine-grained
tokens. Custom: nothing but the setup steps above.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| An agent merging into `main` with the machine account's token, by any command or script | The ruleset requires a code owner's approval, which only the owner can give; the machine account isn't on the bypass list | None from that token; a misconfigured ruleset or `CODEOWNERS` would reopen it |
| An agent reaching the owner's own login on the same machine (`env -u GH_TOKEN gh …`, the keychain through git) | Setup step 5: agents as a separate macOS user, without the owner's logins (Claude Code's sandbox was tested and leaves the keychain readable) | Until step 5 is done, the owner's login is one command away and goes through the owner's bypass; the deny rules and the deploy approval are what's left |
| An agent approving, then merging, a PR it didn't open (Dependabot's, the owner's) | Only a code owner's approval counts | None, while `CODEOWNERS` names only the owner |
| A workflow approving or merging | No Workflows permission on the token; Actions can't approve PRs (repository setting) | Turning either on reopens it; the setting isn't checked by anything |
| An agent changing settings, rulesets, secrets or environments | Write role and a token without Administration, Secrets or Environments | Write can still push branches, open and close PRs and issues, and delete branches other than `main` |
| The machine account's token leaking | Fine-grained, two repositories, an expiry date; kept out of Git (`settings.local.json`) | Until it expires or is revoked, whoever holds it can do what the account can |
| The owner approving without reading | Approval is now a step of every agent PR, beside the deploy's | Two clicks can become habit; the deep-read label stays the real read |

## Consequences

- The machine account's token can't merge or approve, whatever an agent
  runs with it. Merging becomes the owner's alone only once agents can't
  reach the owner's own login (step 5). The deny rules stay, as a first
  catch.
- Agents can't open `ci:` PRs that change workflows: GitHub refuses the
  push without the Workflows permission. Those become the owner's, or
  the token gains it for one PR.
- Agents' comments and PRs show under the machine account, so the owner
  can tell them from their own.
- Each agent PR costs one more click (approve). Dependabot's PRs need
  the approval too. The owner's own PRs merge by bypass.
- One more account, token and expiry to keep. A token that expires stops
  agents pushing until it's renewed.
- It doesn't stop an agent doing harm within Write: closing PRs, pushing
  a bad branch, deleting a branch. Those are visible and reversible.
- Revisit when: GitHub changes what Write or rulesets allow; agents need
  a permission the token lacks; the owner wants agents to merge (the
  template's `Merges: agents`), which this rules out; or a second person
  joins and can approve.
