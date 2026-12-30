# 0048: Unattended agents in Claude Code cloud sessions, on the machine account

Status: Accepted · 2026-12-29; superseded in part by [0049](0049-remote-control-of-agents-sessions-with-a-full-login.md) (managed settings, not `agents-home`'s login, keep the connectors out; the fallback container needs its own Claude credential, as `agents-home` no longer has a token)

## Context

[0047](0047-agents-as-a-standard-macos-user-with-their-own-clones.md)
covers attended work: agents as the macOS user `agents-home`, with the
owner at the Mac. Its Consequences leave unattended work (a task that
runs while the owner is away or the Mac is off) to a later record, and
the roadmap's Next up item 8 (the owner's ask, 2026-12-27) names Claude
Code cloud sessions for it, with a dev container as the fallback.

On 2026-12-27 a Docker copy of the cloud image (Ubuntu 24.04, x86_64, a
fresh clone, no `.env`) ran `npm ci` and `scripts/check.sh` on Node 24,
and both passed. What Claude Code's docs said on 2026-12-29
([on the web](https://code.claude.com/docs/en/claude-code-on-the-web),
[quickstart](https://code.claude.com/docs/en/web-quickstart),
[cloud environments](https://code.claude.com/docs/en/cloud-environments),
[security](https://code.claude.com/docs/en/security),
[scheduled tasks](https://code.claude.com/docs/en/routines),
[settings](https://code.claude.com/docs/en/settings),
[dev containers](https://code.claude.com/docs/en/devcontainer)):

- **GitHub access.** A session reaches GitHub either through the Claude
  GitHub App or through a `gh` token sent with `/web-setup`: "Claude
  Code sends your `gh` token to Anthropic. Anthropic stores it encrypted
  with your claude.ai account, and your cloud sessions use it for
  GitHub access until it expires or you remove it." Disconnecting it at
  claude.ai/customize/connectors deletes it there. Scheduled tasks'
  commits and PRs "carry your GitHub user"; the docs don't say so for
  interactive sessions in as many words.
- **Credentials and the proxy.** GitHub credentials "never enter the
  session VM. The VM holds a short-lived credential scoped to that
  session, and GitHub traffic goes through an Anthropic proxy." The
  proxy refuses branch deletions and tag pushes but "doesn't limit
  which branches a push can update", and "a rule that access can bypass
  doesn't block a session's push". It refuses GitHub's GraphQL
  endpoint, so `gh pr` and `gh issue` get a 403 (also with a `GH_TOKEN`
  of one's own); `gh api` over REST works.
- **Attribution.** Claude Code asks for a `Claude-Session:` trailer on
  cloud commits unless `attribution.sessionUrl` is `false` in a
  settings file the session reads. A session started on one repository
  reads its `.claude/settings.json`, where this repository already has
  `sessionUrl: false`. Only such a session reads it: a project thread
  or a session with a second repository added reads none of its
  permission rules, hooks or `env`, and `allow` rules are never read in
  an Anthropic-hosted environment
  ([settings in cloud sessions](https://code.claude.com/docs/en/settings#settings-in-cloud-sessions)).
- **Environment.** Node 22 by default, 24 at `/opt/node24/bin`;
  `SessionStart` hooks run in every session, with `CLAUDE_CODE_REMOTE`
  set to `true`; the environment's variables are readable by "anyone
  who uses the environment". Network access is None, Limited (the
  default, an allowlist with GitHub and npm's registry) or Full. 4
  vCPUs, 16 GB, 30 GB of disk.
- **Unattended.** Sessions "keep working when your laptop is closed",
  and scheduled tasks start them on a schedule, by API or on GitHub
  events (which need the Claude GitHub App installed). They run in auto
  mode, a classifier allowing or blocking what would otherwise ask, and
  "can still stop and wait for you to answer a permission prompt".
  `claude --cloud` can also bundle the local repository (its history on
  every branch, and uncommitted changes to tracked files) and upload it,
  even with `/web-setup` connected.
- **Connectors.** A scheduled task includes all of the claude.ai
  account's connectors by default, writes included, and what they do
  "appears as you"; their traffic goes through Anthropic's servers, not
  the session's network allowlist. [0047](0047-agents-as-a-standard-macos-user-with-their-own-clones.md)
  keeps them from `agents-home` only because its `setup-token` login
  doesn't fetch them, and a cloud session runs under the owner's
  claude.ai account.
- **Cost.** Cloud sessions count toward the Claude plan's usage limits,
  "and there's no separate charge for the cloud VM". Past the limits,
  scheduled runs are refused unless usage credits are turned on.
- **Dev containers.** Claude Code's reference container has a firewall
  script and allows `--dangerously-skip-permissions` for unattended
  runs as a non-root user, but "dev containers do not prevent a
  malicious project from exfiltrating anything accessible inside the
  container, including the Claude Code credentials".

| Option | Cost |
| --- | --- |
| **Cloud sessions with the machine account's token, sent by `/web-setup` from `agents-home`; a dev container on the Mac as the fallback** | The token is stored by Anthropic with the owner's claude.ai account; sessions use the owner's Claude plan; `gh pr` and `gh issue` need their REST equivalents; worktrees, cleanup and the dev bot don't apply there |
| Cloud sessions through the Claude GitHub App | Sessions act for the owner's GitHub identity, which is on the `main` ruleset's bypass list, so a push to `main` would get through (the docs' rule above) |
| A dev container on the Mac, unattended (`--dangerously-skip-permissions`) | The Mac stays on; both tokens are inside the container, readable by the agent; a container runtime and a Linux build of `better-sqlite3` to keep |
| A GitHub Actions workflow running Claude Code | A Claude credential as a repository secret, a workflow agents can't change (0046), and runs started by text anyone can post on a public repository |
| Attended work only (0047, as now) | Nothing happens while the owner is away |

## Decision

Unattended agent work runs in Claude Code cloud sessions that act on
GitHub as the machine account (`AlexLe08-dev`): the owner connects its
token with `/web-setup` from `agents-home`, whose `gh` is that account,
and never connects their own GitHub login or installs the Claude GitHub
App for cloud sessions. Sessions start from the owner's prompt
(claude.ai/code, `claude --cloud` or a scheduled task), never from a
GitHub event, and each starts on this one repository, never as a
project thread or with a second repository added, so it reads
`.claude/settings.json`. The cloud environment holds no secret: no
`.env`, no variables but non-secret ones, network access Limited. The
owner's claude.ai connectors are off in the cloud environment and
removed from every scheduled task. Usage credits stay off. If cloud
sessions become unavailable or can't act as the machine account, the
fallback is a dev container on the Mac, run as a non-root user with
Claude Code's reference firewall, holding only the machine account's
token and the agents' Claude token, never the owner's files.

**Why:** Autonomous agent work is a long-term goal for me as a developer, and this is one of the first steps towards it: a simple setup to learn how well the workflow fits me before building more around it. The agents act as the machine account, never as me, because a cloud session's push gets through any rule my own access can bypass, and that would undo what 0044 set up. A cloud environment means the work doesn't depend on my Mac being on or powerful enough. If that changes, or friction keeps coming back (slow setup, sessions stalling on prompts, unattended runs eating into my plan), the dev container is the fallback to try.

## Threat model

This adds to 0044's, 0046's and 0047's threat models; theirs stand
otherwise. Assets: `main` (it deploys once the owner approves), the
machine account's token, the owner's claude.ai account, and the
owner's Claude plan. Actors: an agent acting wrongly through confusion
or a prompt injected by text it reads (an issue, a comment, a fetched
page), now with no one watching; and anyone who gets into the owner's
claude.ai account. The trust boundary is Anthropic's session VM and its
GitHub proxy, with GitHub's ruleset behind them. Standard pieces: the
cloud VM, the GitHub proxy, `/web-setup`'s stored token, auto mode's
classifier, `.claude/settings.json`'s deny rules (a first catch, as in
0044), GitHub's rulesets and token scopes. Custom: the setup above
(`/web-setup` from `agents-home`, never the App, sessions on one
repository, no secret in the environment, connectors off, usage
credits off) and the fallback container's configuration; later the
`SessionStart` hook and AGENTS.md's cloud section, in their own PRs.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| A session pushing to `main` or merging through an identity on the ruleset's bypass list | Only the machine account's token is connected; it isn't on the bypass list, and only a code owner's approval counts (0044) | The owner connecting their own login (a `/web-setup` from their own user, or the Claude GitHub App) reopens it; nothing checks which token is connected but the PRs' author. The read-only session (Consequences) confirms it |
| The token leaving the Mac | Stored encrypted by Anthropic with the owner's claude.ai account, never inside the VM, which gets a short-lived credential per session; disconnected at claude.ai/customize/connectors, revoked on the machine account's token page | Anyone in the owner's claude.ai account can start sessions as the machine account; the token still lasts its 90 days (0046) wherever it's kept |
| A prompt injected by text on the public repository, acted on with no one watching | Sessions start only from the owner's own prompt, never on a GitHub event; the token can't merge, approve or change workflows (0044, 0046); auto mode's classifier blocks what it judges risky | Within a session, an agent can still read and act on an issue or comment it was pointed to: push branches, open PRs and issues, comment, anywhere public as the machine account (0046) |
| Secrets in the cloud environment read by a session or anyone using it | No secret goes in: no `.env` (so no local-dev Discord token, and no second dev bot), no secret variables, no network secrets | A secret added later to the environment is readable by every session |
| Sending data out of the VM | Network access Limited: the docs' default allowlist (package registries, GitHub, cloud SDKs, container registries) | Everything allowed is reachable, GitHub included, and the repository is public anyway; with connectors off, nothing in the VM is private but the session's credential |
| An injected prompt reading or sending through the owner's claude.ai connectors (Gmail, Drive), which 0047 keeps from `agents-home` | Connectors off in the cloud environment and removed from each scheduled task (they're included by default); ones not needed disconnected at claude.ai/customize/connectors | Each new scheduled task includes them again until removed, and nothing checks that; outside the network allowlist, so Limited doesn't stop them |
| A session that doesn't read `.claude/settings.json` (a project thread, a second repository) | Sessions start on one repository only (Decision) | Starting one otherwise drops the deny rules, `sessionUrl: false` and the `SessionStart` hook together; the ruleset still stops a merge |
| The owner's Claude plan used up by unattended runs | Runs count toward the plan's limits; usage credits stay off, so past the limits runs are refused, not billed | Unattended runs can leave little of the plan for the owner's own sessions |
| A session stalling on a permission prompt | Seen in the session list; it does nothing while it waits | Work is late, not wrong |
| The fallback container's tokens read by the agent | Only the machine account's token and the agents' Claude token, as `agents-home` already has (0047); non-root, the reference firewall, no host secrets mounted | The same tokens as attended work, now with no one watching; the Mac stays on |

## Consequences

- Agents can work while the owner is away, and their PRs still wait
  for the owner's approval and merge.
- In the cloud, `gh pr` and `gh issue` don't work: an agent uses `gh
  api` over REST, as it already does for `gh pr edit` (0046). There are
  no worktrees, no `cleanup-merged.sh` and no dev bot: a session has one
  clone and one branch, and nothing that logs in to Discord runs there.
  So nothing in the cloud is tried against a live Discord server.
- To follow, each in its own PR: a `SessionStart`
  hook, run only when `CLAUDE_CODE_REMOTE=true`, putting
  `/opt/node24/bin` first through `CLAUDE_ENV_FILE` and running `npm ci`
  (Node 22 is the default and `npm ci` doesn't refuse it); AGENTS.md's
  cloud section; then the same for quick-start-repo. One read-only
  session first confirms how long setup takes, that PRs and comments
  show as `AlexLe08-dev`, that no `Claude-Session:` trailer appears,
  how `claude --cloud` starts a session (a clone or an uploaded bundle)
  and whether that one can push, and that `/web-setup` works from
  `agents-home`, whose Claude login is a `setup-token` one. If the
  trailer appears, the owner switches the squash commit default to the
  PR's title and description. If `/web-setup` wants a claude.ai sign-in
  there (a `/login` that 0047 found doesn't stick under `sudo -iu`, and
  that brings the connectors back), the owner runs it once from their
  own session with `GH_TOKEN` set to the machine account's token for
  that one command, and checks the identity it reports; failing that,
  the fallback.
- Its limits: one GitHub identity per claude.ai account, so the
  owner's own cloud sessions also act as the machine account; the
  owner's Claude plan bounds how much runs; scheduled tasks are a
  research preview and may change; a session on two repositories (this
  one and quick-start-repo) reads neither's settings, so each repository
  gets its own sessions; and the fallback needs the Mac on.
- Revisit when: the read-only session shows PRs under another
  identity, or `/web-setup` refuses the classic token; Anthropic
  changes the proxy (GraphQL, the bypass rule), where credentials
  live or which settings a cloud session reads; agents need
  GitHub-event triggers, a secret, a connector or Discord in the cloud,
  or one session across both repositories; the plan's limits get in the way of the owner's own work; or
  the fallback is needed.
