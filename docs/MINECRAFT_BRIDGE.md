# Minecraft bridge (`mcbridge`)

`mcbridge` runs on the machine that hosts a Minecraft server and posts to Discord:

- when the server comes up and when it stops;
- players joining and leaving;
- in-game chat, each line under the player's name;
- real problems: errors with their stack trace, crashes (from the server's crash reports), the port already in use, and lag that keeps repeating.

It doesn't post routine noise (anti-cheat kicks, the occasional "Can't keep up!", `INFO` chatter), and it holds back repeats of the same error. It is separate from the bot. It reads the server's `logs/latest.log` and posts through Discord **webhooks**, so the bot's token never leaves the bot's VM, and nothing has to be opened in a firewall ([decision 0005](decisions/0005-minecraft-bridge-webhook-helper.md)). The design and its open questions are in [Track A of the plan](plans/minecraft-ff14-features.md#track-a-minecraft-bridge).

Paired with the bot in its dashboard, it also does **two-way chat**: messages posted in the Discord channel show in game, and players can link their Minecraft name to their Discord account to choose the picture shown with their chat. See [Two-way chat](#two-way-chat) once the steps below work.

**Supported today:** vanilla servers (checked against a 26.3 server's log). Paper, Fabric and Forge come later, each once a sample log has been checked. One copy of `mcbridge` runs per Minecraft server.

## What a channel looks like

| In the log | In Discord (for example) |
|---|---|
| `Done (8.1s)! For help, type "help"` | 🟢 **Survival** is up (started in 8.1 s) |
| `Stopping server` | 🔴 **Survival** is stopping |
| `Steve joined the game` / `left the game` | ➕ **Steve** joined / ➖ **Steve** left |
| `Steve has made the advancement [Stone Age]` (or completed the challenge, reached the goal) | 🏆 **Steve** has made the advancement **Stone Age** (🏅 for a challenge, 🎯 for a goal) |
| `System chat: Steve fell from a high place`, or any other death of a player who is online | 💀 Steve fell from a high place. Replies to commands typed in the server's console look like deaths in the log and aren't posted. |
| A mob with a name (a name tag, an anvil) dying | 🪦 Rex was slain by Skeleton. Villagers without a name aren't posted. |
| `<Steve> hello` | `hello`, sent as **Steve**, with Steve's picture (see `avatars`) |
| `/say` from Steve: `[Steve] restart soon` | 📢 restart soon, sent as **Steve**, with Steve's picture. From the console, RCON or a command block, sent as the server. |
| `/me`: `* Steve waves` | _waves_, sent as **Steve**, with Steve's picture. From the console, RCON or a command block, sent as the server. |
| An `ERROR` with a stack trace | ⚠️ **Survival**: Error (ERROR), then the message and trace in a code block |
| The same error again within 10 minutes | Nothing at first; later, one summary with how many times it repeated |
| `Can't keep up!` 5 times in 5 minutes | ⚠️ **Survival**: Lagging: “Can't keep up!” repeated (WARN) |
| `FAILED TO BIND TO PORT` | ⚠️ **Survival**: Can't bind to its port: the server didn't come up (WARN) |
| A new file in `crash-reports/` | ⚠️ **Survival**: Crashed (FATAL), then the report's description and exception in a code block, and the report's file name |
| The server crashing again within 10 minutes | Nothing at first (a crash is never held back by the limit of 5 alerts a minute, only by being a repeat); later, one summary with how many more times it crashed |

Nothing typed in Minecraft can ping anyone: every post turns mentions off, `@everyone` included. Chat reads exactly as typed: Discord formatting in it (`**bold**`, `# heading`, `||spoilers||`, `[text](link)`, `<@id>`, custom emoji) is escaped and shows as plain text. Links stay clickable. Lines that arrive within a second of each other from the same sender are joined into one message.

## 1. Install Node.js 24

`mcbridge` needs **Node.js 24** (it runs the TypeScript files directly) and nothing else: no `npm install`, no build.

- **Windows / macOS:** the LTS installer from [nodejs.org](https://nodejs.org), version 24.
- **Linux:** your distribution's Node 24 package, or on Debian and Ubuntu, NodeSource as in [`ORACLE_CLOUD_DEPLOYMENT.md`](../ORACLE_CLOUD_DEPLOYMENT.md) §4.

Check it with `node --version` (it should print `v24.…`).

## 2. Get the code

Clone the repository (or download it as a ZIP from GitHub and unzip it) anywhere on the Minecraft host:

```sh
git clone https://github.com/AlexLe08/shrimp-fried-this-rice.git
cd shrimp-fried-this-rice
```

To update later: `git pull` (or download the ZIP again, keeping your `mcbridge.json`), then restart `mcbridge`.

## 3. Create the webhooks

**For two-way chat, skip this step:** pairing in the dashboard makes the webhooks and hands over a config that holds them ([Two-way chat](#two-way-chat), step 1). Then fill in step 4's `logPath` in that config, or let [`init`](#let-init-fill-in-logpath-and-turn-on-rcon) do it.

In Discord, for the channel the server's messages should go to: **Edit Channel → Integrations → Webhooks → New Webhook**. Name it after the server, then **Copy Webhook URL**. You need **Manage Webhooks** in that channel.

Use one webhook for chat and another, in a staff channel, for alerts. Or use the same URL for both to get everything in one channel.

**The URL is a password.** Anyone who has it can post in that channel under any name. Keep it out of screenshots and out of git. If it leaks, delete the webhook in the same menu and create a new one; the old URL stops working at once.

## 4. Write the config

Copy `mcbridge.example.json` to `mcbridge.json` in the repository folder, then fill it in. Any `mcbridge*.json` other than the example is git-ignored, so the webhook URLs can't be committed by accident.

```json
{
  "serverName": "Survival",
  "logPath": "/path/to/server/logs/latest.log",
  "crashReportsDir": "/path/to/server/crash-reports",
  "webhooks": {
    "chat": "https://discord.com/api/webhooks/…",
    "alerts": "https://discord.com/api/webhooks/…"
  },
  "ignorePatterns": [],
  "avatars": {
    "default": "generated",
    "players": {}
  }
}
```

| Key | |
|---|---|
| `serverName` | Shown in every message, and the sender name of everything but chat. 1 to 80 characters, without "clyde" or "discord" (Discord refuses those in a webhook's name). Give each server its own if several share a channel. |
| `logPath` | The server's `logs/latest.log`. A relative path is read from the config file's folder. On Windows, write backslashes doubled (`"C:\\mc\\logs\\latest.log"`) or use forward slashes: a single backslash can make a different, valid path (`\t`, `\n`, `\r`, `\b` and `\f` are escapes in JSON, so `C:\temp` loses its `t`). |
| `crashReportsDir` | Optional: the server's `crash-reports` folder, next to `logs`. Each new report in it is posted as an alert; reports already there when `mcbridge` starts, or written while it wasn't running, aren't. The folder needn't exist yet (the server makes it at its first crash). A relative path is read from the config file's folder; on Windows, write backslashes as for `logPath`. Leave it out to post no crash reports. |
| `webhooks.chat` | Start, stop, joins, leaves and chat. A webhook URL as Discord copies it: a thread or forum post (`?thread_id=…`) isn't supported yet. |
| `webhooks.alerts` | Errors, crashes, lag, port problems, the log or crash-reports folder becoming unreadable, and summaries of repeats. May be the same URL as `chat`. |
| `format` | Optional; only `"vanilla"` for now. |
| `bot` | Written by pairing in the dashboard, for [two-way chat](#two-way-chat): the bot's address, the bridge's id and its secret. Leave it as given. A config without it is a one-way bridge. |
| `serverPropertiesPath` | For two-way chat, where the server's `server.properties` is, if not beside `logs/` (the folder `logPath`'s file is in). Relative to this file. Refused without `bot`. |
| `rcon` | For two-way chat, `{ "host": …, "port": … }` (either or both), when RCON isn't on `127.0.0.1` at `server.properties`' `rcon.port`: in Docker, the port published on the host; with `server-ip` set, that address ([A server in Docker](#a-server-in-docker)). Refused without `bot`. |
| `ignorePatterns` | Optional: regular expressions (case-sensitive) for messages that should never alert, added to the built-in list (`was kicked for floating too long`, `moved too quickly!`, `moved wrongly!`). Only lines that would alert are affected: `ERROR` and `FATAL`, a port already in use, and repeated lag. Other warnings are never posted, so they need no pattern. Add one when an error turns out to be harmless and keeps posting. |
| `avatars` | Optional: the picture beside each player's chat lines. `default` is for players not listed in `players`: `"generated"` (the default) picks one of 10 bundled pictures from the name, so a player keeps theirs and nothing about them leaves Discord; `"skin"` shows their skin's head; `"none"` uses the webhook's own picture. In `players`, by Minecraft name (case doesn't matter), each can also be `"generated:0"` to `"generated:9"` (to part two players who got the same picture) or an `https` link to an image. See below before choosing `skin`. |

**Skins go through a third party.** For `skin`, Discord loads the head from [mc-heads.net](https://mc-heads.net/), so that service learns the player's UUID each time Discord fetches it. `mcbridge` reads the UUID from the login line in the log; if it never saw that line (the player logged in more than about 1 MiB of log before `mcbridge` started, or before the log was last replaced), it sends the player's name instead. Set it only for players who agreed, for example `"players": { "Steve": "skin" }`. On an offline-mode server, `skin` shows a generated picture instead: those accounts have no Mojang skin, and looking the name up would show whoever owns it. `mcbridge` knows a server is in offline mode from the first login it sees, so until someone logs in after it starts, a player it has no login line for is looked up by name.

```json
"avatars": {
  "default": "generated",
  "players": {
    "Steve": "skin",
    "Herobrine": "generated:7",
    "Notch": "https://example.com/notch.png"
  }
}
```

`mcbridge` refuses to start if anything is wrong, and lists every problem at once. That includes keys it doesn't know, so a typo can't be silently ignored. A config saved with a byte order mark (Windows PowerShell 5 does this) is fine.

**A server in Docker:** run `mcbridge` on the host, not in the container, and point `logPath` at the host side of the container's data volume. For example, if the `docker-compose.yml` in `/srv/mc` mounts `./data:/data`, that's `/srv/mc/data/logs/latest.log`, and `crashReportsDir` is `/srv/mc/data/crash-reports`. Write it as an absolute path: a relative one is read from the config file's folder, not the Compose project's. On Docker Desktop (Windows and macOS), check that `mcbridge` notices the log being replaced when the server restarts (step 5). Some of its shared folders don't report the file identity `mcbridge` uses to spot a new log, which leaves only the file shrinking as the signal.

## 5. Try it once by hand

Start `mcbridge` **before** the Minecraft server, or the "is up" message is missed:

```sh
npm run mcbridge -- --config mcbridge.json
```

It prints `watching … for Survival` (and `watching … for new crash reports` if `crashReportsDir` is set), and whether the log it found says the server is up. If it says the log doesn't exist yet and the server has run before, `logPath` is wrong. A relative `--config` is read from the folder you typed the command in. Then start the server, join, type in chat, and stop the server: each should appear in Discord within a couple of seconds. To check crash reports without crashing the server, copy a report already in `crash-reports/` (or any text file) into that folder under a new name ending `.txt`: a "Crashed" alert should follow within about 10 seconds. Press **Ctrl+C** to stop `mcbridge`. It posts anything still queued, waiting up to 5 seconds, before exiting.

Everything `mcbridge` has to say goes to its console, prefixed `[mcbridge]`.

## 6. Start it automatically

`mcbridge` has to be running whenever the server is, and started before it. Pick one of these per OS. Each starts `mcbridge` at boot or login, restarts it if it stops, and keeps its console output in a log file.

Replace the paths: the repository folder, the config, and `node` (`where node` on Windows, `which node` on macOS and Linux).

### Windows: a loop script, started by Task Scheduler

Task Scheduler's own restart option only covers a task that fails to start, not a program that stops later. So `mcbridge` runs inside a small script that restarts it. Save as `mcbridge.bat` in the repository folder:

```bat
@echo off
cd /d "C:\mc\shrimp-fried-this-rice"
:loop
"C:\Program Files\nodejs\node.exe" src\minecraft\bridge\main.ts --config mcbridge.json >> mcbridge.log 2>&1
timeout /t 10 /nobreak >nul
goto loop
```

Its output goes to `mcbridge.log` beside it, which is where to look for the messages in Troubleshooting. A scheduled task has no console window to show them.

1. Open **Task Scheduler → Create Task**.
2. **General:** name it `mcbridge`, and choose **Run whether user is logged on or not** if the server runs without anyone logged in.
3. **Triggers:** **At startup** (or **At log on**, if the server starts when you log in).
4. **Actions:** **Start a program**, with **Program** set to the full path of `mcbridge.bat`.
5. **Conditions:** clear **Start the task only if the computer is on AC power**.
6. **Settings:** clear **Stop the task if it runs longer than**.

If you start the server by hand from a `.bat` instead, start `mcbridge` from the same one, so it is always first:

```bat
start "mcbridge" /D "C:\mc\shrimp-fried-this-rice" mcbridge.bat
timeout /t 2
java -Xmx4G -jar server.jar nogui
```

Run by hand (step 5), Ctrl+C or closing its window lets `mcbridge` post what's queued first. **End task** in Task Manager, or ending the scheduled task, stops it at once.

### macOS: launchd

Save as `~/Library/LaunchAgents/local.mcbridge.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>local.mcbridge</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>src/minecraft/bridge/main.ts</string>
    <string>--config</string>
    <string>mcbridge.json</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/Users/you/mc/shrimp-fried-this-rice</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/Users/you/mc/mcbridge.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/you/mc/mcbridge.log</string>
</dict>
</plist>
```

Then load it with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.mcbridge.plist`. Its console output goes to `mcbridge.log`.

- **Stop it until the next login:** `launchctl bootout gui/$(id -u)/local.mcbridge`.
- **Stop it for good:** do the same, then delete the plist.

A LaunchAgent runs only while that user is logged in. If the Mac runs the server with nobody logged in, it needs a LaunchDaemon instead (the plist in `/Library/LaunchDaemons`, with a `UserName` key).

### Linux: systemd

Like the bot's own unit ([`ORACLE_CLOUD_DEPLOYMENT.md`](../ORACLE_CLOUD_DEPLOYMENT.md) §7). Save as `/etc/systemd/system/mcbridge.service`:

```ini
[Unit]
Description=mcbridge (Minecraft to Discord)
After=network-online.target
Wants=network-online.target

[Service]
WorkingDirectory=/home/minecraft/shrimp-fried-this-rice
ExecStart=/usr/bin/node ./src/minecraft/bridge/main.ts --config mcbridge.json
Restart=on-failure
RestartSec=5
User=minecraft

[Install]
WantedBy=multi-user.target
```

`User` must be able to read the server's log. If the server runs as a systemd unit too, add `Before=minecraft.service` (with that unit's name) under `[Unit]`, so `mcbridge` starts first. Then enable it with `sudo systemctl daemon-reload && sudo systemctl enable --now mcbridge`. Its output is in `journalctl -u mcbridge -f`.

## Two-way chat

With two-way chat, messages posted in the bridge's chat channel also show in game, as `[Discord] Name: text`. It goes through the bot: `mcbridge` connects out to it over HTTPS, so still nothing is opened in a firewall, and puts each message into the game with `tellraw` over the server's RCON ([decision 0006](decisions/0006-discord-to-minecraft-chat.md)). Players can also link their Minecraft name to their Discord account and choose the picture shown with their chat. Minecraft to Discord works as above, straight through the webhooks, even while the bot is away.

It needs the bot in the Discord server, and one of the Discord server's admins, who manage its Minecraft servers: its owner, an Administrator, or a member with one of its admin roles (or with Manage Server, if the server counts it), chosen on the dashboard's server settings page.

### 1. Pair the server in the dashboard

In the [dashboard](https://shrimp-fried-rice.alexle.dev), log in with Discord, then **Your servers → the Discord server → Minecraft servers → Add a Minecraft server**. Give the Minecraft server's name and pick the chat and alerts channels (they may be the same). The bot makes a webhook in each, so it needs View Channel and Manage Webhooks in both, and Read Message History and Add Reactions in the chat channel (it reacts ⛔ to messages posted there while they can't reach the game: the server down, RCON failing, or the helper not connected); you need View Channel and Manage Webhooks in them too.

The next page shows the whole `mcbridge.json` **only once**: the server's name, both webhooks, and `bot` (the bot's address, the bridge's id and its secret). Save it as `mcbridge.json` in the repository folder and fill in `logPath` ([step 4](#4-write-the-config)), or let [`init`](#let-init-fill-in-logpath-and-turn-on-rcon) do it and step 2's RCON settings at once. Add any of step 4's optional keys you want (`crashReportsDir`, `ignorePatterns`, `avatars`). If it's lost, **Regenerate its config** on the Minecraft servers page gives a new one.

**Already running a one-way bridge?** Keep your `mcbridge.json`, replace its `webhooks` with the new ones, and add `bot`. The webhooks you made by hand in step 3 are no longer used: delete them in Discord.

### Let `init` fill in `logPath` and turn on RCON

With `mcbridge.json` saved from the dashboard, `init` does the rest of step 1 and step 2's `server.properties` for you. From the Minecraft server's folder (it also looks in a `data` folder inside it, where Docker images such as `itzg/minecraft-server` keep the server's files):

```sh
npm --prefix /path/to/shrimp-fried-this-rice run mcbridge -- init --config /path/to/shrimp-fried-this-rice/mcbridge.json
```

Or from the repository folder, naming the server's: `npm run mcbridge -- init --server /path/to/server --config mcbridge.json`. Relative paths are read from the folder you typed the command in. On Windows, write the paths with backslashes.

It prints the log and `server.properties` it found, then:

- **RCON:** if it's off, or its password is one `mcbridge` would refuse, it asks before turning it on with a new random password, as step 2 describes, and keeps the old file as `server.properties.bak`. Only `enable-rcon` and `rcon.password` change; comments and every other setting stay as they were. The password isn't printed: `mcbridge` reads it from the file. It takes effect at the server's next restart. With RCON already on and a good password, it changes nothing.
- **The config:** writes `logPath` into it, asking first if it already names another file, then lists anything else `mcbridge` would refuse in it. Without `--config`, it prints the `"logPath"` line to paste instead.

If `server.properties` doesn't exist yet, start the server once (it writes the file), stop it, and run `init` again. A Docker image that writes `server.properties` from its environment variables may undo the RCON change at the next start: then set it through the image, as [below](#a-server-in-docker). The rest of step 2 (never forwarding the port) still applies.

### 2. Turn on RCON

`init`, above, does this for you. By hand:

RCON is the server's remote console, a TCP port that takes commands. In the server's `server.properties`:

```properties
enable-rcon=true
rcon.password=<a long random password>
rcon.port=25575
```

Then restart the server, which reads these only as it starts. `mcbridge` reads the same file each time the server starts (beside `logs/`, or where `serverPropertiesPath` says), so the password isn't written anywhere else.

**The password must be hard to guess.** RCON sends it unencrypted, and whoever reaches the port gets the server's console. `mcbridge` refuses one under 12 characters, one with fewer than 5 different characters, and one whose letters are only common words (`minecraft`, `password`, `changeme`, `admin`, `rcon`, `server`, `qwerty`, `letmein`): it posts an alert ("rcon.password in server.properties is too easy to guess") and puts nothing into the game. To make one with the Node from [step 1 at the top](#1-install-nodejs-24), on any OS:

```sh
node -e "console.log(require('node:crypto').randomBytes(18).toString('base64url'))"
```

It prints 24 letters, digits, `-` and `_`. Avoid `\` in a password written by hand: in `server.properties` it starts an escape. To fix a refused password, put a new one in `server.properties` and restart the server; `mcbridge` reads it at that start and needn't be restarted.

**Never forward the RCON port** (25575) on your router or open it in a firewall: `mcbridge` connects from the same machine, on `127.0.0.1`. If `server.properties` sets `server-ip` and RCON doesn't answer on `127.0.0.1`, give `mcbridge` that address: `"rcon": { "host": "192.168.1.20" }` in `mcbridge.json`.

### A server in Docker

RCON is inside the container, so `mcbridge` on the host reaches it only through a published port. Publish it on `127.0.0.1` alone, so other machines can't reach it. In `docker-compose.yml`:

```yaml
ports:
  - "25565:25565"
  - "127.0.0.1:25575:25575"
```

`mcbridge` connects to the port `server.properties` names, which is the one inside the container. If you publish it on another host port (`127.0.0.1:25576:25575`), tell `mcbridge` with `"rcon": { "port": 25576 }`. `server.properties` is in the data folder beside `logs/`, so `mcbridge` finds it from `logPath`.

Many images write `server.properties` from environment variables at each start, overwriting changes made in the file. Then set RCON and its password through the image's own variables (its docs name them), and after the next start check that the file shows `enable-rcon=true` and your password. If the image already turns RCON on, `mcbridge` uses it as it is, as long as the password passes the rule above.

For example, `itzg/minecraft-server` turns RCON on by default, on port 25575, with a new random password at each start. `mcbridge` reads it from `server.properties` each time the server starts, so leaving `RCON_PASSWORD` unset works; only publishing the port is left to do.

Docker fixes a container's published ports, and its mounts, when it's created. A container made from Docker Desktop's **Run** form usually publishes only the game port, so publishing RCON means creating it again: stop it, rename it (`docker rename mc mc-old`, kept until the new one works), and `docker run` a new one with the same image, environment variables and data folder, adding `-p 127.0.0.1:25575:25575`. `docker inspect <container>` lists what it has now: `.Config.Env`, `.Mounts` and `.HostConfig.PortBindings`. Check that `/data` is a folder on the host (`bind` in `.Mounts`), not a Docker volume: on Docker Desktop a volume lives inside its own VM, where `mcbridge` can't read the log, and an unnamed one can be deleted with the container.

### Keep the files private

`mcbridge.json` now holds the bridge's secret and webhook URLs: anyone with it can post in the bridge's channels and receive its chat. `server.properties` holds the RCON password.

- **macOS and Linux:** `chmod 600 mcbridge.json`, as the user that runs `mcbridge`.
- **Windows:** keep the repository folder inside your user folder (`C:\Users\you\…`), which other accounts on the PC can't read by default. A folder at the top of `C:`, such as `C:\mc`, can be read by every account.

The user running `mcbridge` must read the log and `server.properties`, and write `mcbridge.settings.json` beside the config (the bridge's settings from the dashboard, below; no secret in it). In Docker the data folder often belongs to the container's user: if `mcbridge` can't read `server.properties`, it says so in an alert.

**If `mcbridge.json` leaks**, anyone with it can post in the bridge's channels under any name and ping `@everyone` (only `mcbridge`'s own posts are kept from pinging), so use **Regenerate its config** on the Minecraft servers page. It replaces the secret and both webhooks and deletes the old webhooks, so the leaked file stops working at once (the page names any old webhook Discord wouldn't delete; delete those by hand in the channel's settings). Put the new `webhooks` and `bot` in `mcbridge.json`, keeping the rest, and restart `mcbridge`.

### 3. Start it and announce it

Restart `mcbridge` ([step 5](#5-try-it-once-by-hand) or [6](#6-start-it-automatically)). It prints `two-way chat: connecting to https://shrimp-fried-rice.alexle.dev`, then `connected to the bot`. Separately, whenever the server comes up (or is found running), it prints `two-way chat is on: messages from Discord go into the game` once RCON's settings pass.

The first time it connects, the bot posts in the chat channel: "Messages posted in this channel now also show in game on **Survival**, under your server nickname. Posting here means you're OK with that. …" **Nothing from the channel goes into the game until that announcement is posted**, and moving chat to another channel announces it again there. The Minecraft servers page says whether it has been. As that's the members' only notice, tell the channel beforehand, and say it in the channel's topic, for example: "Messages here also show in game on Survival."

Then post in the chat channel: it should show in game a moment later, as `[Discord] YourNickname: text`.

### What reaches the game

- Messages and replies in the chat channel from members: not from apps or webhooks, so the bridge's own posts don't come back. Each shows on one line under the sender's server nickname. Mentions show as `@name`, `@role` and `#channel`, custom emoji as `:name:`, attachments as `[image]` or `[file]`, a sticker as `[sticker]`, and a reply starts `(reply to Name)`. A long message is cut with `…` to fit RCON's limit on a command.
- At most 5 messages a second; more are dropped. Slowmode on the channel is the tool for a busy one.
- While the server is down, messages are dropped, not kept for later, and the "is stopping" post says so. With this helper up to date, the bot also reacts ⛔ to each one, and at the first of each outage says in the channel what the ⛔ means (the bridge's settings page in the dashboard can turn either off, pick another emoji, or space the posts further apart); that covers a crash too, which logs no stop line but leaves a crash report the helper reads (`crashReportsDir`). A crash without a report looks to this helper like RCON not answering: after 2 minutes, chat gets the same mark and the "problem on its side" post. The same goes while two-way chat is off with the server up (an RCON setting or password problem, or RCON not answering for 2 minutes), with this helper up to date: the post says messages won't reach the server until a problem on its side is fixed, and the alerts channel says which. The same goes too, with any version of this helper, while it hasn't been connected to the bot for a minute (stopped, or its host offline): the bot holds chat 30 s for it, then drops it, so it marks it and says the server isn't connected to Discord. A message marked just before the helper reconnects may still reach the game. Not in the bot's first 2 minutes after a restart, while helpers reconnect.
- While the bot restarts (a deploy takes seconds), it catches up afterwards: up to 20 messages from the last 5 minutes go in, in order ([decision 0010](decisions/0010-catch-up-after-bot-restarts.md)).
- Chat passes through the bot's server in memory only, encrypted between `mcbridge` and the bot, and is never stored or logged.
- `mcbridge` also tells the bot whether the server is up and which players are on, each time that changes (from its log, and a new crash report counts as down), the same way: in memory only, never stored or logged.

### Settings in the dashboard

**Change its settings** on the Minecraft servers page sets the server's name, the prefix (`[Discord]` by default) and its colour, the picture players get in Discord by default, and one for a particular player, and which posts go to the chat channel besides chat (start and stop, joins, leaves, deaths, named mobs' deaths, advancements, `/say`, `/me`; all on at first). `mcbridge` applies them at once, and they win over `serverName` and `avatars` in `mcbridge.json`. It keeps them in `mcbridge.settings.json` beside the config, so its posts keep them while the bot is away; delete that file to forget them. The same page lists linked players, any of which can be removed. The Discord server's owner chooses a role whose members may manage its Minecraft servers too.

### Linking a player's account

Any member of the Discord server can link their Minecraft name, to choose the picture shown with its chat:

1. In the dashboard's **My Minecraft accounts** (or with `/minecraft link name:` in Discord), they get a six-digit code.
2. Within 10 minutes, they type `!link 123456` in game chat. Codes live only in the bot's memory, so a bot restart (every deploy) voids waiting ones, and they get a new one. `mcbridge` doesn't post that line to Discord: it checks the code with the bot and answers that player alone in game. An answer that sends them to the dashboard ends with its address, which opens My Minecraft accounts when clicked.
3. In My Minecraft accounts (or with `/minecraft avatar`), they choose the picture: their Discord picture, their skin's face, a generated picture, or the server's choice.

Linking works only with `online-mode=true` in `server.properties` (the default): on an offline-mode server anyone can log in under any name. A linked picture is used while the member is still in the Discord server and logs in with the account they linked. Otherwise, and while the bot can't be reached, the player gets the server's pictures.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `invalid config:` and a list | Fix each item; `mcbridge` exits until the config is right. |
| An alert: "mcbridge can't read the server log" | `logPath` points at a folder, or the user running `mcbridge` can't read the file. It posts at most once every 10 minutes; the console (or `mcbridge.log`) has the error. |
| `doesn't exist yet; waiting for it` in the console | Normal before a new server's first start. Otherwise `logPath` is wrong (check the backslashes on Windows). |
| `answered 404` or `answered 401` in the console | The webhook was deleted or its URL is wrong. `mcbridge` stops posting to it; fix the URL and restart. |
| A chat line from the server's name, starting **Steve:** | Discord refused the player's name as a sender, so the line went out under the server's name instead. |
| Nothing at all after the server restarts | The log may be on a share that doesn't report file identity (see Docker above). Restarting `mcbridge` picks the new log up. |
| `rate limited … dropped a post` | Discord was refusing posts for a while; some lines were lost. Very busy chat can do this. |
| An alert: "mcbridge can't read the crash-reports folder" | `crashReportsDir` points at a file, or the user running `mcbridge` can't list the folder. At most once every 10 minutes, like the log's. |
| A crash, but no "Crashed" alert | `crashReportsDir` isn't set or points at the wrong folder (a folder that doesn't exist looks the same as no crashes yet), or `mcbridge` wasn't running when the report was written. The crash's `ERROR` lines in the log are still posted as errors. |
| A player's picture is Discord's default one | For a moment as a message appears, that's normal: Discord is still loading the picture. If it stays, Discord couldn't load the image: a broken `https` link in `players`, or mc-heads.net (for `skin`) or GitHub (for generated pictures) not answering. `mcbridge` can't tell, as Discord fetches the image, not `mcbridge`. |
| No "is up" message | `mcbridge` started after the server. Start it first. |

For two-way chat, each alert below is posted once per run of `mcbridge`. All but "RCON hasn't answered" mean nothing from Discord goes into the game until the cause is fixed:

| Symptom | Cause |
|---|---|
| An alert: "RCON is off in server.properties", or "rcon.password … is empty" | [Turn on RCON](#2-turn-on-rcon), then restart the server. |
| An alert: "rcon.password in server.properties is too easy to guess" | Set a new password as in [Turn on RCON](#2-turn-on-rcon), then restart the server. |
| An alert: "mcbridge can't read …server.properties" | The code in parentheses says why. `ENOENT`: it isn't beside `logs/` (set `serverPropertiesPath`). `EACCES` or `EPERM`: the user running `mcbridge` can't read it. Anything else is a broken escape in the file (such as a `\u` not followed by four hex digits): fix it, then restart the server. |
| An alert: "rcon.port in server.properties isn't a port number" | Set `rcon.port` to a number from 1 to 65535 (25575 by default), then restart the server. |
| An alert: "the server refused rcon.password" | The password was changed while the server ran: restart the server. Or `rcon` in `mcbridge.json` points at another server. |
| An alert: "RCON hasn't answered on 127.0.0.1:25575 for 2 minutes" | The server is down (a crash logs no stop), or in Docker the port isn't published on `127.0.0.1`, or is published on another port ([A server in Docker](#a-server-in-docker)), or `server-ip` is set (set `rcon.host`). `mcbridge` keeps trying. |
| A notice from the bot that the config "was regenerated in the dashboard", or that the Minecraft server "was removed in the dashboard"; in `mcbridge`'s console, `two-way chat stopped: unauthorized` | Regenerated: put the new `webhooks` and `bot` in `mcbridge.json` and restart `mcbridge`. Removed: stop `mcbridge`, or pair it again (Add a Minecraft server). `mcbridge`'s own alert ("the bot no longer accepts this bridge's secret") goes through the old alerts webhook, which is deleted just after the notice, so it usually doesn't arrive. |
| An alert: "another mcbridge connected with this bridge's secret" | Two copies run with the same config. Stop one; restart the other if it's the one that stopped. |

These aren't alerts:

| Symptom | Cause |
|---|---|
| Messages from Discord don't show in game | The bot hasn't announced the relay yet (the Minecraft servers page says so), or the server isn't up. If the page still says it hasn't been announced while `mcbridge` prints `connected to the bot`, the chat webhook may have been deleted in Discord: **Regenerate its config**. `the bot couldn't be reached` in the console means the bot is away, for example restarting for a deploy; `mcbridge` keeps trying. Posts from apps and webhooks are never relayed, and more than 5 a second are dropped. |
| A player's `!link` is refused | Their in-game answer says why. A code works once, within 10 minutes, for the name it was given for; after 5 wrong ones that name's codes stop working, and they get a new one. A bot restart (every deploy) voids waiting codes too. The server needs `online-mode=true`. |

## Not yet

- Paper, Fabric and Forge log formats.
- `/say` from a command block that was given a name with a space in it.
- Deaths before 26.3, whose log lines don't start with `System chat: `.
- Deaths of a player who has been on since before `mcbridge` started, if their join is further back in the log than it reads at startup: posted again once they rejoin.
