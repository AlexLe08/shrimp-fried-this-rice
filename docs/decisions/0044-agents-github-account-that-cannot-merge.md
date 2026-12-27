# 0044: Agents on their own GitHub account, which can't merge or approve

Status: Proposed · 2026-12-26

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
made by that person, who answers for it
([Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service)).
Required approvals in a ruleset are free on a public repository.

## Decision

Agents work as a machine account. It gets the repository's Write role,
not Admin. The `main` ruleset also requires one approving review, with
approval of the most recent push. Its bypass list holds only the
repository admin role (the owner), for PRs the owner opens by hand. An
agent opens a PR as the machine account; the owner approves it, then
merges.

Setting it up is the owner's (agents can't create accounts, and
`gh ruleset` is denied):

1. Create the machine account, with its own email, and invite it as a
   collaborator with Write.
2. On that account, make a fine-grained token for this repository and
   quick-start-repo: Contents, Pull requests and Issues read and write,
   Metadata read; no Administration, no Secrets, no Environments.
3. Give it to agents only: `GH_TOKEN` in `.claude/settings.local.json`'s
   `env` (gitignored), so the owner's own `gh` keeps the owner's login.
   Pushes go over HTTPS through `gh`'s credential helper, so they're the
   machine account's too.
4. In the `main` ruleset: require one approval and approval of the most
   recent push, with Repository admin on the bypass list.
5. Then a PR changes `AGENTS.md`: the PR's opener is the machine account,
   and the reviewer's "comments by the PR's opener" means it.

**Why:** TODO(Alex)

## Threat model

Assets: `main` (it deploys once the owner approves) and the repository's
settings. Actors: an agent acting wrongly through confusion or a prompt
injected by text it reads (an issue, a comment, a fetched page). The
trust boundary moves from the agent's instructions to GitHub's
permissions. Standard pieces: GitHub's roles, rulesets and fine-grained
tokens. Custom: nothing but the setup steps above.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| An agent merging into `main`, by any command or script | The ruleset requires an approval the machine account can't give its own PR; it isn't on the bypass list | An agent with the owner's token (an old login, or the owner's shell) could still bypass; keep `GH_TOKEN` the only token agents see |
| An agent changing settings, rulesets, secrets or environments | Write role and a token without Administration, Secrets or Environments | Write can still push branches, open and close PRs and issues, and delete branches other than `main` |
| The machine account's token leaking | Fine-grained, two repositories, an expiry date; kept out of Git (`settings.local.json`) | Until it expires or is revoked, whoever holds it can do what the account can |
| The owner approving without reading | Approval is now a step of every agent PR, beside the deploy's | Two clicks can become habit; the deep-read label stays the real read |

## Consequences

- Merging becomes something only the owner can do, whatever an agent
  runs. The deny rules stay, as a first catch.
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
