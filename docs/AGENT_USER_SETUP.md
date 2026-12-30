# Agents' macOS user

How AI agents get their own macOS user for attended work on this
repository, and why
([decision 0047](decisions/0047-agents-as-a-standard-macos-user-with-their-own-clones.md),
building on [0044](decisions/0044-agents-github-account-that-cannot-merge.md)
and [0046](decisions/0046-agents-classic-token-public-repo.md); its
Claude login is
[0049](decisions/0049-remote-control-of-agents-sessions-with-a-full-login.md)'s).
The owner set it up on 2026-12-28, and moved it to a full claude.ai
login with Remote Control on 2026-12-30. Unattended work (Claude Code cloud
sessions) isn't covered yet (roadmap, Next up).

## The machine

The user itself is set up from the owner's dotfiles, whose
[`SETUP.md`](https://github.com/AlexLe08/dotfiles/blob/main/SETUP.md)
(its Phase 13, with the full login since the dotfiles' #18) has the
steps: a Standard user, `agents-home`, reached with
`sudo -iu agents-home` in a Terminal tab (signed in to the desktop
once, to create its login keychain); its own
clone of the dotfiles and `bootstrap.sh` (not the Brewfile or
`macos.sh`); the drive's "Ignore ownership" off and the owner's folders
closed; and the logins below. That file is the owner's to change (the
machine account can't push there), so this one doesn't repeat it.

What the user ends up with, which this repository relies on:

| Where | What |
| --- | --- |
| `~/.zprofile.local` (`600`) | `GH_TOKEN` (the machine account's token, 0046), `CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE=0` (Homebrew is the owner's); no `CLAUDE_CODE_OAUTH_TOKEN`, which would outrank the login below and turn Remote Control off (its line stays commented out until the owner revokes that token) |
| The login keychain | Claude Code's claude.ai login (the owner's account), from `claude auth login` (0049). Locked after a restart of the Mac (seen once, 2026-12-29): the first `claude` as this user prompts for it and starts signed out, the second has the login |
| `~/.claude/settings.json` (from the dotfiles) | `remoteControlAtStartup`, `agentPushNotifEnabled` and `inputNeededNotifEnabled` on: sessions connect to Remote Control and push to the owner's phone |
| `/Library/Application Support/ClaudeCode/managed-settings.json` (root's, both users) | `{ "disableClaudeAiConnectors": true }`: the owner's claude.ai connectors stay out of every Claude Code session on the Mac, and this user can't change it |
| `~/.gitconfig.local` | `user.name AlexLe08-dev`, `user.email 374527390+AlexLe08-dev@users.noreply.github.com` |
| `~/code/` | the agents' clones of this repository and quick-start-repo |

### The drive

With "Ignore ownership" off, whatever on the drive belongs to a uid
`agents-home` matches (501, or 99, macOS's "unknown" owner, which
every user sees as their own) is that user's to `chmod` and open, so
the owner gives it back (`sudo chown`), the volume's hidden system
folders included (`.fseventsd`, `.Spotlight-V100`,
`.DocumentRevisions-V100`, `.Trashes`, `.TemporaryItems`; 0047's
Context).

- `chown` on those system folders needs Full Disk Access for the
  Terminal app the owner runs it from, even with `sudo`. Turn it on
  for that one step, then off again **before starting any
  `agents-home` session**: `sudo -iu agents-home` runs in that same
  Terminal, so whatever privacy permissions Terminal holds, the agents'
  processes get too.
- To list what's there, use `ls -lna "<drive>"`: `-a` shows the
  dot-folders, and `-n` prints numeric uids, which tells 99, 501 and
  502 apart where names wouldn't.

## This repository

As `agents-home`:

1. Clone into `~/code` (`gh repo clone AlexLe08/shrimp-fried-this-rice`),
   never work in the owner's checkout on the drive, and run
   `gh auth setup-git` once so git asks `gh` (and so `GH_TOKEN`) for
   github.com.
2. Put the local-dev application's `.env` in the clone's root, `600`
   (the owner copies it over; it's the same local-dev token as the
   owner's, never production's). `scripts/new-worktree.sh` copies it
   into each worktree (through `scripts/setup-worktree.sh`).
3. `npm ci`, then `scripts/check.sh`.

The owner's checkout stays the owner's: to try an agent's branch, the
owner fetches it there. Running `git`, `npm` or a script in the agents'
clones as the owner would run whatever an agent left in them (a hook, a
changed script) with the owner's logins, which is what the separate user
is for.

## What each user may run

- `npm run dev` / `npm start`: from either user, never both at once.
  Both use the local-dev token, and two processes on one token double
  every reminder (README's warning). Nothing checks across users, so an
  agent asks first (AGENTS.md, Commands).
- `scripts/dev-hostname.sh`: the owner's only. The tunnel's
  credentials are in the owner's home, which `agents-home` can't read.
- `scripts/cleanup-merged.sh`: each user in their own clone; it sees
  only that clone's worktrees.

## Checks

As `agents-home`, each should hold (all did on 2026-12-28, once the
owner gave the drive's folders and hidden metadata back; 0047's
Context). The drive line matters more than modes: whatever this user
owns, it can `chmod` and open.

```sh
gh api user --jq .login                   # AlexLe08-dev
env -u GH_TOKEN gh api user               # fails: no gh login
security find-internet-password -s github.com   # fails: nothing in the keychain
ls "<drive>/Development Projects" /Users/<owner> /Users/<owner>/.cloudflared   # Permission denied
find "<drive>" -maxdepth 2 -user "$(id -u)" 2>/dev/null | head   # prints nothing
ls -lna "<drive>"                         # every entry 0 (root) or 502, none 501 or 99
[ -w /opt/homebrew/bin ] || [ -w /usr/local/bin ] && echo writable   # prints nothing
git config user.email                     # the machine account's noreply address
```

In a Claude Code session as `agents-home` (0049):

- `/status` says "Login method: Claude Pro account" (not a token).
- `/mcp` lists no claude.ai connector (Gmail, Drive, Vercel, GitHub).
  The full login brings them back unless the managed settings file
  above keeps them off. The plugins synced from the claude.ai account
  (`github`, which fails to connect, `playwright`, `easel`) and Claude
  Code's built-in servers (`claude-artifacts`, `claude-code-remote`)
  are listed; whether to turn them off is open (0049).
- The session shows in the Claude app on the owner's phone.

After changing this user's login, environment or settings, restart the
`claude daemon` (a restart of the Mac does it): sessions parked there
keep the environment it started with, and Remote Control stays rejected
in them until it restarts.
