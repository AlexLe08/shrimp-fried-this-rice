# 0047: Agents as a Standard macOS user, with their own clones

Status: Accepted · 2026-12-28; superseded in part by [0049](0049-remote-control-of-agents-sessions-with-a-full-login.md) (a full claude.ai login in the user's keychain instead of the `setup-token` token; connectors off in managed settings)

## Context

[0044](0044-agents-github-account-that-cannot-merge.md)'s setup step 5
runs agents as a separate macOS user, so they have none of the owner's
`gh` or keychain logins, with "the repo's drive readable and writable by
both". [0046](0046-agents-classic-token-public-repo.md) puts the
machine account's token in the main checkout's
`.claude/settings.local.json`, and that user's `~/.zprofile` once step
5 is done.

Setting step 5 up on 2026-12-28, the owner found that a checkout both
users can write is itself a way into the owner's account. An agent can
leave a git hook in `.git/hooks/`, a changed `scripts/*.sh` or an npm
script in a working tree, and the next `git commit` or `npm test` the
owner runs there runs it as the owner, with the owner's `gh` login and
keychain. That is the gap step 5 was meant to close. Also, the external
drive holding the owner's projects ("Development Projects") had
"Ignore ownership" on, which shows every file on it to every user as
their own, and the owner's home was `750` with group `staff`, which
every Standard user is in.

| Option | Cost |
| --- | --- |
| **A Standard user (`agents-home`) with its own clones in `~/code`; the drive and the owner's home closed to it** | Two clones of each repository, one each; the owner reviews agents' work on GitHub and in their own checkout, not in the agents' clones |
| One checkout on the drive, writable by both (0044's step 5 as written) | Whatever an agent leaves in it runs as the owner next time the owner works there |
| One checkout, read-only to the owner | The owner still runs its scripts and hooks to check a branch, so the same gap |
| A container (Docker) | A Linux build of the native modules and forwarded ports (0044); left as the fallback for the unattended mode (roadmap, Next up) |

What the owner set up, as `agents-home`, and checked on 2026-12-28:

- A Standard (not Administrator) macOS user, `agents-home`, used
  through `sudo -iu agents-home` in a Terminal tab; its clones of this
  repository and quick-start-repo are in `/Users/agents-home/code`.
- The drive's "Ignore ownership" turned off, and "Development Projects"
  (the owner's, uid 502) and the owner's home set to `700`. The review
  found, on 2026-12-28, that the drive's seven other top-level folders
  are owned by uid 501, which on this Mac is `agents-home` (likely the
  owner's uid on an earlier Mac), so with ownership honoured that user
  could read and write them. The owner gave them back the same day: all
  eight are uid 502, five `700` and three `755` (readable, not writable,
  as meant). The volume's six hidden metadata items (`.fseventsd`, the
  file-change log, which names the paths of changes anywhere on the
  drive; the Spotlight index; saved versions; the trash, temporary
  items and `.DS_Store`) were uid 99, macOS's "unknown" owner, which is
  why `agents-home` saw itself as their owner (`stat` showed 501). An
  owner can `chmod`, so their modes didn't keep it out: it could have
  opened any of them. The owner gave them back the same day, in two
  rounds (a first re-check found four still showing as `agents-home`'s,
  and a `chmod` to their own modes went through): `.fseventsd`, the
  Spotlight index and saved versions are root's, the trash, temporary
  items and `.DS_Store` the owner's, and nothing on the drive is owned
  by `agents-home` (the guide's check). The tunnel's credentials (`~/.cloudflared`) are in the
  owner's home, so `scripts/dev-hostname.sh` runs only as the owner.
- The user's shell from the owner's public dotfiles repository (its own
  clone, `bootstrap.sh`; the Brewfile and `macos.sh` skipped, as
  Homebrew and the system settings are the owner's). Its gitignored
  `~/.zprofile.local` (`600`) exports `GH_TOKEN`,
  `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE=0`;
  its `~/.gitconfig.local` sets the identity to
  `AlexLe08-dev <374527390+AlexLe08-dev@users.noreply.github.com>`.
- Claude Code's interactive login didn't stick under `sudo -iu`, so
  the user logs in with a token from `claude setup-token`: a one-year
  OAuth token for the owner's Claude subscription, which "can't
  establish Remote Control sessions or fetch claude.ai connectors"
  ([authentication](https://code.claude.com/docs/en/authentication)).
- Auto-update is off because the dotfiles turn it on (Claude Code runs
  `brew upgrade claude-code`), but Homebrew is the owner's
  (`/opt/homebrew`, owned by the owner) and not writable by this user.
  Claude Code updates from the owner's own session.
- Checks, as `agents-home`: `gh api user` answers `AlexLe08-dev`;
  `env -u GH_TOKEN gh api user` fails (no `gh` login); the keychain has
  no `github.com` entry; `ls` on "Development Projects", on the owner's
  home and on `~/.cloudflared` is refused; `/opt/homebrew` and
  `/usr/local/bin` aren't writable. Not yet: the drive's other folders
  (above).

The machine-level steps are in the dotfiles repository's `SETUP.md`
(a Phase 13 the owner is adding; not on its `main` yet), which the owner maintains (the machine account can't push
there); [`../AGENT_USER_SETUP.md`](../AGENT_USER_SETUP.md) holds this
repository's part.

## Decision

Agents run as the Standard macOS user `agents-home`, in their own
clones under `/Users/agents-home/code`, not in the owner's checkout on
the shared drive. The owner's files (the drive's projects, the
owner's home, and nothing on the drive owned by that user) are closed
to it, except folders the owner leaves readable on purpose. The machine account's token
reaches agents as `GH_TOKEN` from that user's `~/.zprofile.local`, not
from `.claude/settings.local.json`. This supersedes the part of 0044's
step 5 that shares the drive between both users, and the part of 0046
that names `settings.local.json` as where the token lives.

**Why:** Step 5 of 0044 only helps if the agents can't reach anything that runs as me. A checkout we both write to would let an agent plant a git hook or a script that I'd then run as myself, with my GitHub login and keychain, which is the gap the machine account is closing. Giving the agents their own Standard user and their own clones keeps their work on their side, and it reaches me only through a PR I review. A container would have done the same, but a Linux build of the native modules and forwarded ports cost more than a second macOS user for attended work. Closing the drive and my home was part of the same step: once ownership was honoured, anything left with the wrong owner was theirs to open.

## Threat model

This adds to 0044's and 0046's threat models; theirs stand otherwise.
Assets: the owner's macOS account and its logins (`gh`, the keychain,
the tunnel's credentials), the owner's checkouts, and the local-dev
bot's token. Actors: an agent acting wrongly through confusion or a
prompt injected by text it reads. The trust boundary is the macOS user:
standard pieces are Unix file permissions, the drive's ownership, macOS
Standard (non-admin) accounts and the per-user keychain. Custom: the
dotfiles' `~/.zprofile.local` and `~/.gitconfig.local`, and the setup
steps above.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| An agent reaching the owner's `gh` or keychain login (0044's second threat) | Another macOS user, with no `gh` login and no `github.com` keychain entry (checked); git asks only `gh` for github.com | Anything the owner later puts in a place every user reads (`/Users/Shared`, a world-readable file) |
| An agent planting a hook or script the owner then runs as themselves | Separate clones: the owner never works in the agents' clones, nor they in the owner's; "Development Projects" and the owner's home are `700`, "Ignore ownership" off | `agents-home`'s home is `750` with group `staff`, so the owner can still open the agents' clones: running `git`, `npm` or a script there as the owner reopens it. What an agent pushes reaches the owner only through a PR, which the owner reviews |
| An agent reading or changing the owner's other files on the drive | Every top-level folder is the owner's (uid 502); the private ones are `700` (Context) | Folders left `755` can be read, not changed. The volume's metadata is root's or the owner's, and nothing on the drive is this user's (checked). A mode alone doesn't protect what this user owns, since an owner can `chmod`. Anything later written with uid 501 or 99 (copied from the earlier Mac, say) is `agents-home`'s; the guide's check lists anything on the drive this user owns |
| A process an agent starts reaching the owner's terminal, since `sudo -iu agents-home` runs in the owner's own Terminal tab (escape sequences; typing into the owner's shell with `TIOCSTI` after the session ends) | `sudo`'s `use_pty` gives the session its own pseudo-terminal, so nothing it starts holds the owner's; on by default since sudo 1.9.14 (this Mac has 1.9.17p2) | It was on already (the owner's tab and the session had separate terminal devices, `/dev/ttys001` and `/dev/ttys011`), and the owner set it explicitly in `/etc/sudoers.d/use_pty` on 2026-12-28, so a later default change doesn't turn it off. Output still reaches the owner's terminal emulator, and macOS privacy permissions granted to Terminal cover what starts from it, under Unix permissions: Full Disk Access, which `chown` on the drive's system folders needs, is turned on only for that step and off again before any `agents-home` session (the guide) |
| An agent changing tools the owner runs (Homebrew's `claude`, `gh`, `node`) | A Standard user can't write `/opt/homebrew` or `/usr/local/bin` (checked); no `sudo` | None while the user stays Standard |
| An agent using the tunnel's credentials to put a dashboard on the internet | `~/.cloudflared` is in the owner's closed home; `dev-hostname.sh` is the owner's only | None from this user |
| Two local-dev bots on one token (README's warning), one per user | AGENTS.md: the dev bot runs from either user, never both at once | Nothing checks across users: `cleanup-merged.sh` looks only for processes in its own clone's worktrees. Rests on the agent asking first (AGENTS.md, Commands) |
| `CLAUDE_CODE_OAUTH_TOKEN` leaking | `~/.zprofile.local` is `600` and gitignored by the dotfiles; revocable from the Claude account | It lasts a year and is the owner's subscription; like `GH_TOKEN` (0046), every process an agent starts inherits it |
| Agents reaching the owner's claude.ai connectors (Gmail, Drive and others), which belong to the Claude account, not the macOS user | The `setup-token` login doesn't fetch them, per Claude Code's docs; this user's sessions on 2026-12-28 listed none | A `/login` as the owner's account, or a change on Claude's side, brings them back with whatever they can read and send. `disableClaudeAiConnectors: true` in this user's `~/.claude/settings.json` would keep them off; not set today |

## Consequences

- Agents can no longer reach the owner's own GitHub login: merging is
  the owner's alone (0044's Consequences said so once step 5 was done).
- Two clones of each repository, kept apart: the owner pulls an agent's
  branch into their own checkout to try it, never works in the agents'.
  Each clone has its own `.env` (the local-dev token) and worktrees;
  `cleanup-merged.sh` cleans only its own user's.
- `scripts/dev-hostname.sh` is the owner's. Agents can run the dev bot,
  but only when the owner's isn't running, and nothing checks that.
- Claude Code updates only from the owner's session; the agents' user
  runs whatever version Homebrew has.
- One more token to renew: the Claude token's year, beside
  `GH_TOKEN`'s 90 days.
- It covers one Mac with the owner at it (attended work). It doesn't
  cover unattended work (Claude Code cloud sessions), still to plan
  (roadmap, Next up), nor a second machine, which repeats the setup.
- Revisit when: the agents' user needs Administrator, or the owner
  needs to work in the agents' clones; the interactive Claude login
  works under `sudo -iu` (dropping the year-long token); the connectors
  show up in this user's sessions; the agents move to cloud sessions or
  a container; or a second Mac runs agents.
