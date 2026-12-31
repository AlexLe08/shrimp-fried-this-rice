# 0049: Remote Control of the agents' sessions, with a full claude.ai login

Status: Accepted · 2026-12-30

## Context

[0047](0047-agents-as-a-standard-macos-user-with-their-own-clones.md)
signs `agents-home` in to Claude Code with a token from `claude
setup-token`, since the interactive login didn't stick under `sudo
-iu`. Such a token "can't establish Remote Control sessions or fetch
claude.ai connectors", and
[0048](0048-unattended-agents-in-cloud-sessions-on-the-machine-account.md)
relies on the second half: it keeps the owner's connectors from
`agents-home` "only because its `setup-token` login doesn't fetch
them".

The friction behind roadmap item 8 is sessions waiting on the owner
while they're away from the Mac: in bed with the Mac at home and awake,
on weekends, and soon at networking events. On 2026-12-29, looking back
at records 0043 to 0048 (several written before their setup was tried),
the owner chose to add Remote Control to `agents-home`'s sessions first,
and to write this record only after trying it, from what was found.

What Claude Code's docs said on 2026-12-30
([Remote Control](https://code.claude.com/docs/en/remote-control),
[settings](https://code.claude.com/docs/en/settings)):

- **Login.** Remote Control needs a claude.ai subscription login
  (`/login` or `claude auth login`). Tokens from `claude setup-token`
  or `CLAUDE_CODE_OAUTH_TOKEN` "can't establish Remote Control
  sessions", and API keys aren't supported.
- **Connection.** The local session "makes outbound HTTPS requests
  only and never opens inbound ports"; it registers with the Anthropic
  API and polls for work, and the claude.ai apps reach it through
  Anthropic's servers. Commands run on the Mac, but while connected
  "the session transcript, including your messages, Claude's
  responses, and tool activity, is stored on Anthropic servers".
  Auto-connected sessions "appear only in your own account's Claude
  apps and grant no one else access".
- **Trusted devices.** Off by default; once on, steering a session
  needs an enrolled device and a sign-in "no more than 18 hours old",
  else one Face ID, Touch ID or passkey prompt. "Log out of all
  devices" revokes.
- **Pushes.** "Push when Claude decides" (`agentPushNotifEnabled`) and
  "Push when actions required" (`inputNeededNotifEnabled`, permission
  prompts and questions); pushes are skipped while the connected
  terminal is in use. Forwarded permission prompts stay open until
  answered.
- **Connectors.** `disableClaudeAiConnectors` stops Claude Code
  fetching claude.ai connectors; a `true` from any settings file is
  honoured even over a managed `false`, and nothing in a user's own
  settings overrides a managed key.

| Option | Cost |
| --- | --- |
| **A full claude.ai login for `agents-home` (one desktop sign-in for its keychain, then `claude auth login`), the token dropped; connectors off in managed settings; trusted devices required** | The connectors and the account's synced plugins come with the login, so they must be switched off; the login lives in a keychain that a restart locks; Remote Control transcripts are kept by Anthropic |
| Keep the `setup-token` login (0047, as now) | No Remote Control: sessions wait at the Mac until the owner is back |
| Agents in the owner's macOS account (one account, one login) | Undoes 0047: an agent reaches the owner's `gh` login, keychain and checkouts |
| A dev container on the Mac with Remote Control inside | A claude.ai login inside the container, a Linux build of the native modules and forwarded ports (0047, 0048) for what a second macOS user already gives |
| A third-party app that drives several agents | Another party holding the sessions and their logins; worth it only once a second agent vendor runs here |
| 0048's cloud sessions | Needed only once agents must run with the Mac off; their follow-ups (the read-only session, the `SessionStart` hook) not yet done |

What the owner did and found, as `agents-home`, on 2026-12-29 and
2026-12-30:

- **Signing in.** A desktop sign-in as `agents-home` created its login
  keychain (`login.keychain-db`), which the user never had (it was only
  reached through `sudo -iu`). With `CLAUDE_CODE_OAUTH_TOKEN`
  commented out in `~/.zprofile.local` (kept for rollback), `claude
  auth login` first failed at a keychain password prompt, then
  succeeded without one (the keychain likely already unlocked).
  `/status` in a fresh `sudo -iu` shell: "Login method: Claude Pro
  account". The dotfiles already set `remoteControlAtStartup` and
  `agentPushNotifEnabled`, and `pmset` sleep is 0.
- **The daemon kept the old login.** A fresh session connected to
  Remote Control and showed in the Claude app, but switching away
  parks a session in the `claude daemon`, and returning attaches to
  the daemon's copy, which had inherited the environment the daemon
  started with (2026-12-28, with the token): Remote Control was
  rejected there ("Claude.ai login was rejected — run /login"), as in
  every background session. A restart of the Mac fixed it: a login or
  environment change reaches daemon-hosted sessions only once the
  daemon restarts.
- **After a restart, the keychain is locked.** The first `claude` as
  `agents-home` raised the keychain prompt and started without the
  login; the second had it. After every restart, the owner unlocks
  that keychain once before any agent session or Remote Control works.
- **The connectors came with the login.** The restarted daemon brought
  the owner's claude.ai connectors into agent sessions: Gmail (send),
  Google Drive, Docs and Sheets (write and share), Vercel (including
  buying domains and credits) and GitHub (including merging a PR,
  likely as the owner's GitHub account, which is on the `main`
  ruleset's bypass list). Auto mode's deny list stops `gh pr merge`,
  not the connector's merge tool. The same day the owner wrote
  `/Library/Application Support/ClaudeCode/managed-settings.json`
  (root-owned, both users) with `{ "disableClaudeAiConnectors": true }`,
  and `/mcp` listed no claude.ai connector after.
- **So did the account's plugins.** `/mcp` still lists two plugins
  synced from the claude.ai account into `~/.claude/plugins/synced`:
  `github`, a remote GitHub MCP server whose `Authorization: Bearer`
  header comes from an environment variable `agents-home` doesn't set,
  so it fails to connect (it would act as whatever token that variable
  held), and `playwright` (`npx @playwright/mcp@latest`, unpinned, a
  local browser running as `agents-home`). Claude Code's built-in
  servers stay too, acting on the owner's claude.ai account: an agent
  session on 2026-12-30 listed `claude-artifacts` (publishes private
  pages, and lists, reads and deletes the owner's artifacts, their
  comments and their data, a delete asking first), `claude-code-remote`
  (reads what the owner's cloud sessions said) and an `easel` plugin.
- **Remote Control works.** After the restart, switching away from a
  session and back keeps Remote Control on, and the owner's and
  `agents-home`'s sessions show in one list in the Claude mobile app
  (one claude.ai account).
- **Trusted devices and pushes.** "Require trusted devices" turned on
  (2026-12-30). No push came at first: only "Push when Claude decides"
  was set, and a test from a session the owner was watching was
  skipped as "terminal is active". With `inputNeededNotifEnabled` set
  too (the dotfiles' #17), a permission prompt reached the phone, tried
  away from the terminal. The dotfiles' #18 documents the login in
  `SETUP.md`'s Phase 13.

## Decision

`agents-home` signs in to Claude Code with a full claude.ai login (the
owner's account), kept in its own login keychain, instead of a
`setup-token` token, so its sessions connect to Remote Control at
startup and push to the owner's phone when they wait on an answer. The
owner's claude.ai connectors are switched off for both macOS users in
root-owned managed settings (`disableClaudeAiConnectors`), which
`agents-home` can't change, and "Require trusted devices" is on for
the claude.ai account. The dotfiles set the same Remote Control and
push settings for the owner's own macOS user, so both users' sessions
are in one list. Agents stay in `agents-home` (0047). This
supersedes 0047's login (the `setup-token` token in
`~/.zprofile.local`) and 0048's assumption that `agents-home`'s login
keeps the connectors out; 0048's cloud steps wait until agents need to
run with the Mac off.

**Why:** I had sessions waiting on me whenever I stepped away from the Mac, whether lying down or out and about at events. I want to see and steer these sessions from my phone. This is part of my goal of planning features and verifying the output, rather than watching the code get written. A `setup-token` cannot do Remote Control, so `agents-home` needs the full claude.ai login. The agents remain on their own Mac user to stay separate from my own copies of the code and my personal programs and files. Remote Control is another way into a session, so if the agents ran on my user, my `gh` login, which can merge, would be reachable from the phone. A dev container isolates things more from the Mac, but the logins would still sit inside it, with more performance cost and setup effort. I tried the setup before writing this record, and it showed the login brings my claude.ai connectors with it. In response, the connectors are off in managed settings, which agents can't change, and trusted devices is on, so my Mac and phone are the main devices that can steer the agents' sessions and my own. The main cost is unlocking the keychain after each restart, which I accept for now.

## Threat model

This adds to 0044's, 0046's, 0047's and 0048's threat models; theirs
stand otherwise. Assets: the owner's claude.ai account and what its
connectors reach (Gmail, Drive, Vercel, the owner's GitHub identity on
the ruleset's bypass list), its artifacts and cloud-session
transcripts, `main`, the agents' sessions on the Mac, the owner's own
Claude Code sessions (on Remote Control too, running as the owner's
macOS user with their `gh` login), and the owner's phone. Actors: an agent acting wrongly through
confusion or an injected prompt, now with the owner often away and
answering from a phone; and anyone who gets into the owner's claude.ai
account or phone. Trust boundaries: the macOS user (0047), the root-owned
managed settings file, and Anthropic's servers between the Mac and the
Claude apps. Standard pieces: Claude Code's claude.ai login and
Remote Control, managed settings, the macOS keychain, claude.ai's
trusted devices, Apple's push notifications. Custom: the dotfiles'
settings (`remoteControlAtStartup`, both pushes), the managed settings
file's one key, and the setup steps above.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| An agent using the owner's claude.ai connectors: sending mail, sharing Drive files, buying from Vercel, merging a PR as the owner's GitHub account, which the ruleset lets through | `disableClaudeAiConnectors: true` in `/Library/Application Support/ClaudeCode/managed-settings.json`, root-owned, so a Standard user can't change it, and a `true` wins from any file; `/mcp` lists none (checked 2026-12-30) | Rests on Claude Code honouring the key; a new kind of account integration that isn't a "connector" wouldn't be covered. The owner's own Claude Code sessions lose the connectors too. A `/mcp` check after Claude Code updates is the only test |
| Plugins synced from the claude.ai account running in agents' sessions | `github` fails to connect: the variable its header needs isn't set for `agents-home`. `playwright` runs as `agents-home`, with only that user's files | Setting that variable for `agents-home` would hand the token to every agent session; `playwright` is fetched at `@latest` on each start; any plugin the owner adds to the account later reaches this user too. Whether to turn them off here is open (Consequences) |
| An agent using Claude Code's built-in servers on the owner's account: publishing through `claude-artifacts`, reading or deleting the owner's artifacts, reading the owner's cloud sessions through `claude-code-remote` | Published pages are private to the owner's account, and the server can't share them; a delete asks the user first | An agent can read every artifact and cloud-session transcript of the owner's account, and with them anything private in them; the owner sharing a page without reading it. Whether to turn these off for `agents-home` is open (Consequences) |
| Someone steering a session from another device | Remote Control sessions appear only in the owner's account's apps; trusted devices require an enrolled device and a sign-in under 18 hours old, else Face ID or a passkey; "Log out of all devices" revokes | Anyone holding the owner's unlocked phone, or a device the owner enrolled, steers agents as `agents-home` and the owner's own sessions as the owner, whose `gh` login can merge. The 18-hour rule is still to watch over a few days |
| The owner answering a permission prompt in the wrong session, from a phone | Prompts stay open until answered, so there's no timeout to beat | Both users' sessions are in one list, and telling them apart rests on the owner reading which session asks (how the app labels them wasn't checked); a phone shows less of the command than the terminal. In an agent's session a prompt still can't merge (0044); approving one in the owner's own session, taken for an agent's, runs with the owner's logins |
| Session transcripts leaving the Mac | Remote Control is outbound HTTPS only, no inbound port; transcripts are stored by Anthropic as other Claude Code conversations already are | Whatever a session prints (a line of `.env`, a token from `~/.zprofile.local`) is in the stored transcript |
| The full login read and used outside Claude Code by a process an agent starts | It's in `agents-home`'s login keychain, not an environment variable every process inherits (as the token was); revoked by signing out at claude.ai. Connectors not needed disconnected at claude.ai/customize/connectors (GitHub above all, as 0048 suggests), which holds whatever client uses the login | `disableClaudeAiConnectors` binds Claude Code, not the credential: a process running as `agents-home` can ask the unlocked keychain for the login and call claude.ai with it directly, reaching any connector still connected (GitHub's merge as the owner) and possibly the owner's own Remote Control sessions. Whether the login alone, without an enrolled device, can read or steer another session wasn't checked (Consequences). The old `setup-token` token stays valid, and readable in `~/.zprofile.local` as a commented line, until the owner deletes the line and revokes it |
| A login or settings change not reaching daemon-hosted sessions | Restart the `claude daemon` (or the Mac) after any change to `agents-home`'s login, environment or managed settings | A session parked before the change keeps the old environment until then; nothing warns |

## Consequences

- The owner answers agents' questions and permission prompts from the
  phone, so a session waits minutes rather than until the owner is back
  at the desk. Their PRs still wait for the owner's approval and merge.
- After every restart of the Mac, the owner unlocks `agents-home`'s
  keychain once (seen after the one restart so far: the first `claude`
  as that user prompted and started signed out; the second had the
  login). Until then no agent session or
  Remote Control works: there's no recovery from a restart while the
  owner is away.
- A change to `agents-home`'s login, environment or settings reaches
  daemon-hosted sessions only once `claude daemon` restarts.
- The connectors are off for the owner's own Claude Code sessions too,
  which the managed file covers; claude.ai's own apps keep them.
- Plugin sync came with the login, so the owner's account's plugins
  and Claude Code's account-backed servers reach agents. Open: whether
  to turn off `github`, `playwright`, `easel`, `claude-artifacts` and
  `claude-code-remote` for `agents-home`, and whether to disconnect the
  connectors the owner doesn't use at claude.ai (GitHub's first), since
  the managed setting doesn't bind the login itself.
- Still to check: whether the login, used without Claude Code and from
  no enrolled device, can read or steer the owner's Remote Control
  sessions.
- Pushes come only when the owner isn't typing in the connected
  terminal, and only for the two kinds the settings name.
- One login less to renew: the year-long token goes once the owner
  deletes its line and revokes it. How long the full login lasts before
  a new `claude auth login` wasn't checked; with trusted devices on,
  the phone signs in again past 18 hours.
- 0048's fallback dev container held "the agents' Claude token, as
  `agents-home` already has": that token goes, so the container would
  need its own Claude credential (a fresh `setup-token`, or a login
  inside it, which brings the connectors back unless switched off
  there too).
- 0048's worry about `/web-setup` needing a claude.ai sign-in in
  `agents-home` is gone: that user now has one.
- Its limits: it needs the Mac on, awake and signed in once since its
  last restart, and the owner's phone; both users share one claude.ai
  account, one session list and one plan's limits; one Mac.
- Revisit when: Claude Code changes what `disableClaudeAiConnectors`
  covers, or a connector or plugin shows up in `/mcp` for `agents-home`;
  the keychain unlock after restarts gets in the way (a trip while the
  Mac restarts for an update); Remote Control accepts another kind of
  login, or trusted devices' sign-ins get in the way; agents need to run
  with the Mac off (0048's cloud sessions); a second agent vendor runs
  here; or a second Mac runs agents.
