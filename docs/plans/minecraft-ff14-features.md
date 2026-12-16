# Plan: Minecraft bridge, collection tracker, Lodestone news, membership follow-ups, and dashboard

The design for the feature tracks in [`docs/roadmap.md`](../roadmap.md)'s Next up. Planning only; no feature code has been written yet. It was drafted on 2026-11-16 against an older `main` (as of #6) and brought up to date with `main` as of #28 on 2026-11-20.

How to work through it:

- CLAUDE.md's workflow applies to every step: a worktree per PR, `scripts/check.sh`, the `reviewer` agent, a Deploys line, and the README and the roadmap's Done entry updated in the feature's own PR. This plan doesn't repeat those rules; see [Conventions](#conventions-specific-to-this-plan).
- The PRs each track names add its decision records (from [`../decisions/0000-template.md`](../decisions/0000-template.md), with the **Why** left as `TODO(Alex)`).
- Ask the owner for each [input](#inputs-still-needed-from-the-owner) when you reach the step that needs it, not all up front.
- Facts marked **unverified** must be checked before code relies on them. Facts marked **verified 2026-11-20** were checked against the source named.
- If the plan turns out wrong, or a simpler design fits better, say so and update this file in the same PR rather than silently diverging from it.

Tracks A, B, C and E are independent apart from two shared pieces: [decision record 0004](../decisions/0004-feature-storage-modules.md) (feature storage modules) comes first, from [`refactor.md`](refactor.md)'s task 3, and E3's buttons use C4's button routing. Other shared pieces are noted where they occur. Track D (the dashboard) comes after them.

| Track | What it adds | Where it runs |
|---|---|---|
| **A. Minecraft bridge** | Server start/stop, in-game chat, and real errors posted to Discord | A small helper process on the machine that runs the Minecraft server |
| **B. Collection tracker** | `/collection` (members) and `/collectionadmin` (mods) backed by the bot's SQLite database. FF14 mounts are the first collection. | The existing bot on the Oracle Cloud VM |
| **C. Lodestone news** | FF14 Lodestone posts sent to a channel, plus Discord scheduled events for maintenance and other dated announcements | The existing bot on the Oracle Cloud VM |
| **D. Web dashboard** (later) | A site to view and change the bot's settings and data | The VM, inside the bot process |
| **E. Membership follow-ups** | A 30-day role check-in for members who picked a role at onboarding, and a moderator list of trial FC members with a 30-day reminder | The existing bot on the Oracle Cloud VM |

## Decisions already made by the owner

- Minecraft server is **vanilla today**; Paper, Fabric and Forge/NeoForge may follow. The parser must be built to take more formats.
- Minecraft hosts will be **Windows, macOS and Linux**. The helper must run on all three.
- Mount data lives in the **bot's SQLite database** (not Google Sheets). The current spreadsheet is imported once; a CSV export gives a spreadsheet view on demand.
- Mount list is **curated now, expandable later**: start from the mounts in the existing spreadsheet, with categories so groups can be bulk-added.
- Members edit their own entries. Editing someone else's requires a mod.
- The commands are generic (**`/collection`**, not `/mounts`), so a server can track anything (minions, other games) without new code.
- Lodestone news is posted **by the bot itself** (replacing the third-party webhook the server uses today), so the bot can also create **Discord scheduled events** for maintenance. Other dated announcements (PvP season or series start, housing demolition) should be able to become events too.
- Events for other announcements have a **per-server mode: off, manual, or auto**. Auto tries to parse the dates and create the event without a mod; the owner wants to try it and switch back to manual if it proves unreliable.
- A **web dashboard** is wanted for existing and planned features. Its foundation (D0, D1) comes right after the Minecraft bridge's helper-side parts and before the rest of two-way Minecraft chat, which needs it, and before Track B (the owner's call, 2026-11-22). The rest comes after the feature tracks (reasons in Track D).
- The server uses **Discord onboarding** to have new members choose a Free Company or Guest role. Thirty days after choosing, the member is reminded in a chosen channel to check that the role is still right.
- Moderators record **trial FC members by in-game name** (some have no Discord account) with a short editable note. Thirty days later the bot pings moderators to check on them and promote them in game.

Added on 2026-11-20, when the plan was brought onto `main`:

- **Feature storage modules.** Each feature's queries live in its own module, sharing one database handle, rather than all of them growing `storage.ts`. As revised by the owner on 2026-11-20: `src/core/database.ts` opens the handle and keeps the `CREATE TABLE`s and `MIGRATIONS`, and each area's storage module keeps its queries and its own limits. [Decision record 0004](../decisions/0004-feature-storage-modules.md) and the CLAUDE.md update came with [`refactor.md`](refactor.md)'s task 3, before E1. That refactor also moves `src/` into feature folders; its tasks 2, 3 and 6 update this plan's paths and its `storage.ts` and `scheduler.ts` references.
- **Mod-only collection commands are a separate command.** `/collection` is what members use; `/collectionadmin` holds everything that changes a server's collections or someone else's entries, with **Manage Server** as its default permission. A server grants it to a mod role in Server Settings → Integrations, as with `/recruit`. This follows CLAUDE.md's rule that commands changing server settings set `setDefaultMemberPermissions`, and drops the custom mod-role setting.
- **These tracks go ahead of** the roadmap's earlier Next up items (attachments on reminders, the `/remindme` rework).

## Inputs still needed from the owner

Ask for each before the step that needs it.

1. **A real `logs/latest.log` sample** from the vanilla server covering: a full startup, a chat line, a join and leave, the harmless "floating" warnings, and (if one exists) a real error. These become test fixtures. Needed for A2. *Received 2026-11-21*: a startup with a join, chat and leave, and a stop through RCON, from a vanilla 26.3 server in a Docker container (now `test/minecraft/bridge/fixtures/`, player names replaced). No real error or "floating" warning yet; add one as a fixture when it turns up.
2. **The existing mount spreadsheet's layout** (or a CSV export): what the rows and columns are, and how members are named in it (character name, nickname, Discord name). Needed for B5. Do not commit member data to the repo. *No longer needed* (2026-12-04): the owner chose to import only the catalog, and members tick their own items.
3. **Discord webhook URL(s)** for the Minecraft channel(s), created by the owner in Server Settings → Integrations → Webhooks. These are secrets: they live only in the helper's config file, which A5 adds to `.gitignore` (`mcbridge*.json`), like `.env`.
4. **For Lodestone news**: which region's Lodestone to follow (NA, EU, FR, DE, JP), which channel gets the posts, and which data center the group plays on (used to filter maintenance events). All are set at runtime with commands. The bot also needs the **Create Events** permission added to its role in the server.
5. **For membership follow-ups**: the **Server Members Intent** switched on in the Discord Developer Portal for both the production and the dev application (Bot tab). This must be done **before** the code that requests it is merged; see Track E. Channels, roles and day counts are set at runtime with commands.
6. **For the dashboard, when Track D starts**: the D0 decisions, including how the site gets its hostname and HTTPS (see Track D). Decided in decisions 0008 and 0009 (accepted 2026-11-23). The domain, `alexle.dev`, is bought, on Cloudflare, and has a tunnel (2026-11-23); the tunnel's route and `cloudflared` on the VM are set up by hand in D1. Done 2026-11-24 (`ORACLE_CLOUD_DEPLOYMENT.md` section 12).

---

## Track A: Minecraft bridge

Decision record ([0005](../decisions/0005-minecraft-bridge-webhook-helper.md), in the first Track A PR): a separate helper process that posts through a webhook, kept in this repository, rather than anything that uses the bot's token.

### The constraint that shapes the design

The bot runs on the Oracle Cloud VM. The Minecraft server runs on the owner's own machine. The bot cannot see the Minecraft log, so something must run next to the Minecraft server.

That something must **not** log in with the production bot token. `README.md` and `CASESTUDY.md` both record the incident where two processes shared one token and every interaction was handled twice.

### Chosen design: a log-tailing helper that posts to a Discord webhook

```
Minecraft server ──writes──> logs/latest.log ──tailed by──> mcbridge ──HTTPS POST──> Discord webhook ──> channel
```

- `mcbridge` is a standalone Node script in this repo with **zero runtime dependencies** (only `node:fs`, `node:path`, global `fetch`). The Minecraft host needs Node 24 and a copy of the repo, but no `npm install`, so `better-sqlite3` never has to compile on Windows.
- It reads the log file rather than wrapping the server process, so it works with any launcher, start script or hosting panel on any OS.
- It posts through a webhook URL, so no bot token leaves the VM and the VM needs no inbound firewall change. (Two-way chat, A8, later adds an endpoint on the bot, shared with the dashboard and reached through a tunnel: decisions 0006 and 0008.)

What the owner should know about this choice: messages arrive from the **webhook**, not from the bot user. The webhook can be given the bot's name and avatar. The upside is that each chat line can carry the player's own name as the sender.

### Alternatives considered

| Option | Why not (for now) |
|---|---|
| Helper sends events to an HTTP endpoint on the bot | Needs an inbound port opened in both the OCI security list and the VM's iptables, plus TLS or a shared secret. Events are lost whenever the bot restarts. Worth revisiting only if the bot needs to *know* server state (see A-later). Revisited for two-way chat: [A8](#discord-to-minecraft-chat-a8), decision 0006, once the dashboard pays for the endpoint. |
| Helper logs in with the bot token | Forbidden by the two-process rule above. |
| Off-the-shelf plugin or mod (DiscordSRV and similar) | None exist for a vanilla server, which is what runs today. |

### Layout

Code goes under `src/minecraft/bridge/`. The bot loads only the files in an area's `commands/` and `events/` folders (`src/core/loadCommands.ts`), and the bridge is in neither, so the bot never loads it. Being under `src/`, it is also type-checked, linted (including the promise rules) and formatted like the rest. It deploys to the VM with every merge and sits there unused, so a Track A PR's Deploys line is "no runtime change for the bot".

```
src/minecraft/bridge/
  main.ts            # entrypoint: load config, wire tailer -> bridge -> sender, shutdown
  bridge.ts          # wiring, tested: lines -> entries -> events, alerts through the gate, quiet flush, summaries
  config.ts          # load + validate config file / env
  tailer.ts          # polling file tailer
  parseLine.ts       # raw line -> { time, thread, level, logger?, message } | continuation
  classify.ts        # parsed entry -> bridge event | null
  alertGate.ts       # stateful alert rules: lag that repeats, de-duplication, the per-minute cap
  sender.ts          # queue, batching, rate limiting, webhook POST
  formats.ts         # per-flavor line-prefix patterns
test/minecraft/bridge/
  fixtures/*.log     # real log samples, one per server flavor
```

Add to `package.json`: `"mcbridge": "node ./src/minecraft/bridge/main.ts"`. Add `src/minecraft/bridge/main.ts` to the coverage `exclude` list in `vitest.config.ts`, for the same reason as `src/index.ts` (an entrypoint that only wires the tested parts together), and say so in the README's Testing section.

The code must stay within erasable TypeScript syntax (`erasableSyntaxOnly`), because Node runs it by type-stripping.

### Configuration

A git-ignored JSON file, path passed as `--config`. One helper process per Minecraft server.

```jsonc
{
  "serverName": "Survival",                 // shown in messages; lets several servers share a channel
  "logPath": "/path/to/server/logs/latest.log",
  "crashReportsDir": "/path/to/server/crash-reports",   // optional
  "format": "auto",                         // auto | vanilla | paper | forge
  "webhooks": {
    "chat": "https://discord.com/api/webhooks/...",     // start/stop, join/leave, chat
    "alerts": "https://discord.com/api/webhooks/..."    // errors; may be the same URL
  },
  "ignorePatterns": [],                     // extra regexes added to the built-in ignore list
  "avatars": { "default": "generated", "players": {} }   // see Player avatars
}
```

Add `mcbridge*.json` to `.gitignore` in A5 (done, with `mcbridge.example.json` committed and kept valid by a test). A5 accepts only `serverName`, `logPath`, `format` (`vanilla`), `webhooks` and `ignorePatterns`, and refuses any other key, so a misspelt key or one for a feature not built yet (`crashReportsDir` until A7, `avatars` until A4b) fails at startup rather than doing nothing. `serverName` is 1 to 80 characters without `clyde` or `discord`, as it is the fallback sender name. A log the helper can't read (other than a missing one) posts an alert, at most one per 10 minutes; a log missing at startup is only a console warning, as a new server has none yet. A relative `logPath` is read from the config file's folder, and a relative `--config` from the folder the command was typed in (`npm run` itself runs in the repository). A config starting with a byte order mark (Windows PowerShell 5 writes one) is accepted. Shutdown handles `SIGINT`, `SIGTERM`, `SIGHUP` (closing the console window on Windows) and, on Windows, `SIGBREAK`; a second signal exits at once.

### Player avatars (confirmed by the owner 2026-11-21)

The owner wants chat lines to show players' skins, but only for players who agree to their name going to a skin service, and players who don't should still look like different speakers. Discord shows each chat line's `username` (the player's name) either way. Opting out is about the third-party service, not about Discord.

In the first version the helper's config decides, since it belongs to whoever runs the server:

```jsonc
"avatars": {
  "default": "generated",          // for players not listed: skin | generated | none
  "players": {
    "Steve": "skin",               // opted in: their skin's head
    "Alex": "generated",           // opted out: a picture picked from their name
    "Herobrine": "generated:7",    // a generated picture (0 to 9), chosen by hand (two players hashed to the same one)
    "Notch": "https://example.com/notch.png"   // their own picture
  }
}
```

- **`skin`**: a head render from a public skin service, by name or by UUID (the log gives it on login: `UUID of player Steve is …`). The URL goes in the webhook's `avatar_url`, so Discord fetches it and the service sees the player's name or UUID. That's what a player opts into. Which service, and what is still unverified: below.
- **`generated`**: one of a fixed set of pictures, picked by a stable hash of the lowercased name, so a player keeps the same one across restarts and nothing goes to a third party. Two sources:
  - Discord's own default avatars (`cdn.discordapp.com/embed/avatars/N.png`). These are first-party, but there are only a handful (6, `N` = 0 to 5, checked 2026-11-21), so with several players two will often look alike.
  - **Chosen**: 10 distinct PNGs drawn for this repo (the owner capped it at 10 for now), which is public, so Discord can load them from `raw.githubusercontent.com` (it does: the owner's end-to-end test, 2026-11-21). There are fewer collisions than with Discord's handful, and `generated:N` fixes any that happen. More images can be added later; adding them changes which picture a hashed player gets, so say so in that PR.
- **A URL**: any `https` image the player picked.
- **`none`**: the webhook's own avatar.

Checked 2026-11-21 (A4b), by fetching each service's head for one player by name and by UUID, Discord's `embed/avatars/0` to `7`, and reading the services' pages and crafatar's issues: mc-heads.net, minotar.net and crafatar.com all served PNG heads. **mc-heads.net** was chosen: it takes a UUID or a name and answers an unknown player with the default skin, where minotar returns 404 for an unknown name, and crafatar takes only UUIDs, has had outages through 2026 and blocked Discord's image fetchers in 2024 ([crafatar#322](https://github.com/crafatar/crafatar/issues/322)). Both mc-heads and minotar say lookups by UUID are more reliable than by name, so the helper uses the `UUID of player … is …` login line, kept for the server's run (not dropped on leaving: a player logging in again while online logs the new UUID before the old session's leave line), and a name only when it never saw that line (more than the 1 MiB it scans at startup ago, or in a rotated log). Once it has seen a UUID that isn't version 4, the server is in offline mode and no name is looked up until the next start. None of the three publishes terms or rate limits. Discord has 6 default avatars (0 to 5), confirming the choice of 10 bundled pictures. The owner's end-to-end test (2026-11-21, Discord desktop and mobile) showed the bundled pictures, mc-heads.net skins and a linked image; a picture can show Discord's default avatar for a moment before it loads. Still unverified: whether Discord fetches `avatar_url` itself or through its media proxy (its docs set no rule for the field), and how `raw.githubusercontent.com`'s rate limits on anonymous downloads (tightened in 2025, no published number) hold up once Discord caches the pictures.

If a picture's URL is broken, Discord shows its default avatar. The helper can't tell, because Discord fetches the image, not the helper. Avatar choice is a pure function (`avatarFor(player, config)`), tested without I/O, in its own PR after the sender (A4).

Changed (the owner's call, 2026-11-21): players don't choose their picture in game (`!avatar skin` typed in chat). A player who is in the Discord server chooses it in the dashboard, after linking their account by typing a code in game. Everyone else gets the server's `avatars` setting (from the config, or set in the dashboard by the Discord server's owner or an allowed role). Designed in [A8](#discord-to-minecraft-chat-a8), decision 0007; it waits for the dashboard.

### Log line formats

Normalise every flavor to `{ time, thread, level, logger?, message }`. Lines that match no prefix are **continuation lines** (stack traces) and attach to the previous entry.

| Flavor | Prefix shape | Status |
|---|---|---|
| Vanilla | `[12:34:56] [Server thread/INFO]: message` | Verified 2026-11-21 against the owner's 26.3 log. Thread names can contain `/` (`[RCON Client /0:0:0:0:0:0:0:1 #2/INFO]`), so the thread runs to the *first* `/LEVEL]: ` (not the last: the message is player text, and a fake prefix typed in chat must not move the sender) |
| Fabric | Same as vanilla | Unverified; confirm with a fixture before claiming support |
| Paper / Spigot | Same as vanilla in `latest.log`; console shows `[12:34:56 INFO]: message` | Unverified; confirm with a fixture |
| Forge / NeoForge | `[12Nov2026 12:34:56.789] [Server thread/INFO] [net.minecraft.server.MinecraftServer/]: message` | Unverified; confirm with a fixture |

Only vanilla ships in the first version. Each further flavor is one new pattern in `formats.ts` plus one fixture file; nothing else should need to change.

### Events (vanilla messages; confirm each against the sample)

| Event | Trigger | Goes to |
|---|---|---|
| Server started | `Done (8.123s)! For help, type "help"` (verified 2026-11-21) | chat |
| Server stopping | `Stopping server` (verified 2026-11-21) | chat |
| Player joined / left | `System chat: Steve joined the game` / `… left the game` in 26.3 (verified 2026-11-21); older versions omit `System chat: ` (both accepted) | chat |
| Chat | `<Steve> hello`, optionally prefixed `[Not Secure] ` | chat, with `username` set to the player |
| Advancement | `System chat: Steve has made the advancement [Stone Age]`, `… has completed the challenge [ … ]`, `… has reached the goal [ … ]`; the prefix optional (unverified: no real line yet) | chat |
| Death | Any other `System chat: ` line starting with a player name (seen in the owner's 26.3 log: `System chat: Steve fell from a high place`). A catch-all rather than the ~80 death messages, which updates add to (the owner's call, 2026-12-02); only with the prefix, as older versions' lines like `Alex lost connection` would match too. A renamed player's join (`Alex (formerly known as Bob) joined the game`, as recalled) is a join. 26.3 prefixes replies to commands typed in the server console too (`System chat: There are 0 of …`, seen 2026-12-03), so a death is posted only for a player online, tracked from joins and leaves and the startup scan (the owner's call, 2026-12-03); the one killer-first message minecraft.wiki lists (`… showed Steve that not just the floor is lava`) is read for the player after `showed` | chat |
| A named mob's death | `Named entity <description> died: <message>`; the message only. Unnamed villagers (`Villager … died, message: …`) aren't posted (the owner's call). Both formats as recalled from vanilla's code; minecraft.wiki says only that both are logged | chat |
| `/say` | `[Steve] text`, `[Server]` (console), `[Rcon]`, `[@]` (a command block); `[Not Secure] ` optional; never `System chat: `, where a relayed `[Discord] Alice: hi` would be if a version logged `tellraw`. As recalled, unverified. The sender must be a name or `@`, so bracketed command output (`[Steve: Gave 1 [Diamond] to Steve]`) never matches, and text starting `<name> ` is skipped, as a team message (`[Team] <Steve> text`, open to anyone) would read as the team's announcement | chat, under the player, or the server for its own; a sender with no login seen gets a generated picture, not a skin by name |
| `/me` | `* Steve waves`, the same rules; `Server`, `Rcon` and `@` post as the server | chat, under the player, in italics (plain with a link) |
| Error | Any entry at `ERROR` or `FATAL`, with its stack trace | alerts |
| Crash | A new file appears in `crashReportsDir` | alerts |
| Important warning | `WARN` entry matching the allow-list below | alerts |

Chat matching must be anchored at the start of the message, so a player typing `<Admin> hi` cannot impersonate another sender.

Deaths, advancements, `/say` and `/me` came after the first version (2026-12-02, in the table). Also seen in the owner's log and posted as nothing: `Server empty for 60 seconds, pausing`, `Player Steve standing on air - force-sending blocks below` (`INFO`, often a hundred an hour), and `System chat: [Rcon: Stopping the server]` before a stop through RCON.

### Telling real issues from noise

This is the owner's explicit requirement: no alerts for routine warnings such as `was kicked for floating too long!`.

1. **`INFO` and below**: never an alert.
2. **`WARN`**: ignored by default. Alert only if it matches the allow-list:
   - `FAILED TO BIND TO PORT` (vanilla logs this at `WARN`, and it means the server did not come up)
   - `Can't keep up! Is the server overloaded?`, but only when it repeats (5 times in 5 minutes). The owner's log has these in pairs every 5 to 10 minutes as a matter of course, which this threshold leaves alone.
3. **`ERROR` / `FATAL`**: alert, unless it matches the ignore list.
4. **Ignore list** (built-in, extendable through `ignorePatterns`): `was kicked for floating too long`, `moved too quickly!`, `moved wrongly!`. Grow this from the owner's real log.
5. **Stack traces**: collect continuation lines into the entry they belong to. Flush when the next prefixed line arrives or after about one second of silence. Post as one code block, truncated to fit 2000 characters.
6. **De-duplication**: the same normalised message within 10 minutes is posted once, then summarised as a count. Cap alerts at a few per minute overall.

`classify.ts` is a pure function over parsed entries, tested from fixtures. The rules that depend on what came before (lag repeats, de-duplication, the cap) are in `alertGate.ts`, with the time passed in. Copies are told apart by the message and the first stack trace line, since vanilla's `Encountered an unexpected exception` covers any error. Its `summaries(now)` returns the count of a burst that stopped and of alerts the cap dropped with nothing posted after them; the helper calls it every so often and the sender (A4) posts the result as **one** message, so summaries don't get round the cap. When A5 builds `ignorePatterns` into regexes, it builds them without the `g` or `y` flag (`test` on those is stateful and would skip every other match).

### Tailer behaviour

- **Poll, do not use `fs.watch`**: `fs.watch` behaves differently on each OS. Every 500 ms, `stat` the file and read any bytes past the last offset.
- **Rotation**: vanilla renames `latest.log` on startup and creates a new one. If the file is missing, keep polling. If its size is smaller than the last offset, or its inode changed (a new file can outgrow the old offset between two polls), restart from offset 0. The file is opened by path on every poll, so after a rotation the new file is read, not the renamed old one a held handle would point at. Some filesystems (some Docker Desktop and network mounts) report inode 0, leaving only the size check.
- **Startup**: begin at the end of the file so old history is not replayed. Scan the end of the existing content (the last 1 MiB, from a line start) once, without posting, to learn whether the server is currently up. `latest.log` rotates only on a restart, so it can be hundreds of megabytes.
- **Partial lines**: buffer until a newline arrives.

### Sender behaviour

- Every payload sets `allowed_mentions: { parse: [] }`, so `@everyone` typed in Minecraft chat pings nobody. Execute Webhook supports `allowed_mentions` (verified 2026-11-20, [Discord: Execute Webhook](https://docs.discord.com/developers/resources/webhook)).
- The per-message `username` is a player's name. Discord refuses a webhook **name** containing `clyde` or `discord` (case-insensitive) and caps it at 80 characters (verified 2026-11-20, same page, Create Webhook). Discord's docs (checked 2026-11-21) give the rule only for the webhook's name, but it refuses `clyde` in a message's `username` too (the owner's end-to-end test, 2026-11-21). So when a send with the player's name is refused, fall back to the configured server name rather than dropping the line.
- Batch lines that arrive within about a second into one message (lines from the same sender, up to 2000 characters).
- Post with `?wait=true`: without it, Discord answers `204` even for a message it didn't save, so a refused post would look sent (verified 2026-11-21, Execute Webhook).
- A `404` means the webhook was deleted: Discord says not to use it again, so the helper stops posting to it until restarted (verified 2026-11-21, [Rate Limits](https://docs.discord.com/developers/topics/rate-limits)). `retry_after` is in seconds, with decimals; no per-webhook limit is documented, so the helper follows `X-RateLimit-Remaining` and `X-RateLimit-Reset-After` instead of a fixed rate.
- Honour HTTP 429 by waiting `retry_after` and retrying. Drop the oldest queued chat lines if the queue grows past a bound; never drop alerts.
- A failed POST logs to the console and does not crash the helper.
- Each request times out after 15 s. A 429 waits `retry_after` (at least 100 ms, so a zero can't make a tight loop), and a post is dropped after 10 in a row. A post retried after a network error can occasionally appear twice, if Discord saved it before the connection broke; that's accepted.
- When Discord refuses a player's name, the post goes out under the server's name with each line starting `**Steve:**`, and later posts from that name go straight to the fallback.
- Player names are escaped where they're shown as text (`__bob__` is a legal name). Chat text is escaped too (the owner's call, 2026-11-21), so it reads in Discord exactly as typed in game: no headings, spoilers, masked links or code blocks, and `<@id>`, `<#id>`, `<t:…>`, custom emoji and `@everyone` show as their text (mentions never pinged anyway). Links are left alone so they stay clickable. Discord hides each escaping backslash, as its Markdown treats a backslash before punctuation as an escape (the owner's end-to-end test, 2026-11-21).

### Running it on each OS

Document in a new `docs/MINECRAFT_BRIDGE.md`: install Node 24, copy the repo, create the webhook, write the config, then auto-start.

| OS | Auto-start |
|---|---|
| Windows | Task Scheduler entry at logon, or one launcher `.bat` that starts the helper and then the server |
| macOS | `launchd` plist, or one launcher script |
| Linux | `systemd` unit, modelled on the bot's own in `ORACLE_CLOUD_DEPLOYMENT.md` |

The helper must be running before the server starts, otherwise the "started" message is missed.

The owner's server runs in a Docker container (an image whose console prints `[init]` lines). The helper runs on the host and reads the log through the container's data volume, so `logPath` is the host side of `/data`, for example `<volume>/logs/latest.log`. The container's console output (JVM warnings, the image's setup lines) never reaches `latest.log`, so it can't cause alerts.

### Discord to Minecraft chat (A8)

Decision records: [0006](../decisions/0006-discord-to-minecraft-chat.md) (the relay goes through the bot, set up in the dashboard; supersedes 0005 in part) and [0007](../decisions/0007-players-choose-their-picture-from-discord.md) (players linking their Discord account to choose their picture). **Waits for the dashboard's foundation** ([Track D](#track-d-web-dashboard): D0's hostname and HTTPS, and D1's Discord login). Only the parts listed under "Can be built now" go ahead before it.

```
Discord ──gateway (the bot, as today)──> bot on the VM ──HTTPS, the helper connects out──> mcbridge ──RCON: tellraw @a──> Minecraft server
   ^                                         ^  settings, links, pictures                     │
   └──────────── webhook: chat, joins, alerts (as today) ─────────────────────────────────────┘
```

Messages people type in the bridge's chat channel show in game as `[Discord] Name: text`. Players in the Discord server choose their own picture in the dashboard. Without pairing, a helper is today's one-way bridge, unchanged.

#### The owner's calls (2026-11-21 and 22)

- **Pictures are chosen from Discord**, not in game (`!avatar` is dropped). A player in the Discord server chooses their own, as it's shown with their name. Anyone else gets the server's `avatars` setting.
- **Opting in by announcing**: the relay is announced in the channel before it starts.
- **Messages sent while the server is down are dropped**, and the "is stopping" message says so.
- **`[Discord]` and its colour are the defaults.** The Discord server's owner, or members with a role they allow, can change both.
- **Setup moves off the Minecraft host** as far as it can, and two-way chat may be **set up only in the dashboard**, so it waits for Track D's foundation.
- **The bot isn't being published widely** (no App Directory, a few servers). So the production bot relays chat itself; a separate bridge app would only matter at scale (below).

#### How the two ends meet: options

A webhook can only post; it can't read a channel. The Minecraft host sits behind a home router, so nothing can connect to it from outside.

| Option | Verdict |
|---|---|
| **The helper connects out to the bot's HTTPS endpoint, which the dashboard needs anyway; the bot reads the channel and holds the settings** | **Chosen** (2026-11-22). The server owner invites the bot (already done) and works in the dashboard. On the host: a downloaded config, the log path, and the helper. The helper has no Discord protocol in it and no Discord token. The bot already speaks Discord through discord.js. |
| The helper has its own Discord app on the gateway (designed first, in PR #53's history) | Set aside. Each server owner would have to create an app in the Developer Portal, switch on Message Content and Public Bot off, and the helper would carry a hand-written gateway client. It needs no VM endpoint and never puts chat through the VM, which is why DiscordSRV works this way. If this bot is ever published widely, it's the fallback (below). |
| The helper polls REST with its own app | Set aside earlier. It can't receive commands, and has the same per-owner setup as above. |
| The helper uses the bot's own token | Ruled out: two processes on one token (README, `CASESTUDY.md` §2), and the token would leave the VM. |

What this costs, accepted by the owner:

- **Two-way chat waits for Track D's foundation**, and for the endpoint the helper connects to. One-way chat is unaffected.
- **Other servers' chat passes through the VM.** It's relayed in memory and never stored or logged. What the bot keeps is settings, links and pictures, in `bot.db`.
- **The VM is the hub.** While it's down or restarting for a deploy (seconds), two-way chat pauses. Minecraft to Discord still works, as it posts through webhooks straight from the host.
- **The production bot needs the Message Content intent**, which it doesn't use today, and the `GuildMessages` intent. With it, the bot receives every message in every server it's in. It reads only bridge channels and drops the rest unread. Below 10,000 users (Discord counts every member who can see the app, across all its servers) it's switched on in the Developer Portal. Above that it needs an application and a yearly review (Discord's privileged intent review guide, checked 2026-11-22; the rule dates from 10 June 2026). Past that point, or if the review were refused, the bridge would move to a separate app of its own, or to the per-host design. Not a concern for a few servers.

#### The helper's connection to the bot

- **Pairing**: in the dashboard, "Add Minecraft server" makes the bridge's webhooks (the bot has Manage Webhooks) and a random 32-byte secret. Then it offers a ready-made `mcbridge.json`: the endpoint, the secret, the webhooks and the server's name, with `logPath` left to fill in. The secret is shown once. `bot.db` keeps the keys derived from it (below), not the secret itself, as checking and decrypting the helper's messages needs them: they're as sensitive as the webhook tokens already stored there. "Regenerate" in the dashboard replaces the secret and both webhooks at once, deleting the old webhooks, so a leaked `mcbridge.json` is revoked in one step: a leaked webhook URL lets anyone post in that channel under any name and picture. The helper's own posts can't ping anyone: a player typing `@everyone` in game shows in Discord as plain text, with no ping and no ping attempt (the owner's test, 2026-11-23; the helper sends `allowed_mentions` allowing nothing). A post sent directly with a leaked webhook URL, without that setting, does ping `@everyone` (A8h, 2026-12-01).
- **Transport**: the helper connects out over HTTPS, so the Minecraft host opens no port. Long-polling on the bot's Hono server: the helper keeps one request open, and the bot answers it when a message arrives, within about 50 s. A WebSocket would need the `ws` package as well ([decision 0009](../decisions/0009-dashboard-on-hono.md)).
- **Bot to helper**: chat to relay, the bridge's settings (prefix, colour, server name, pictures), linked players' pictures, and link results. **Helper to bot**: server up or down (from the log), `!link` lines, and a player joining (so the bot can look up a linked player's Discord picture).
- **Messages while the helper is away**: the bot holds a chat message for up to 30 s, so one that arrives between two polls, or while the helper reconnects, isn't lost. After that, or while the server is down, it's dropped. While **the bot** is down or restarting for a deploy, it receives nothing over the gateway, and Discord doesn't replay missed messages there. So when it's back, it catches up ([decision 0010](../decisions/0010-catch-up-after-bot-restarts.md)): for each paired bridge, it asks Discord's API for the chat channel's messages after the last one it relayed (that message's id kept in `bot.db`, updated as messages are relayed) and before the first one the gateway has delivered since it was ready. Ids are compared as snowflakes, so nothing is relayed twice. It takes at most 20, none older than 5 minutes, and relays them in order at the normal rate before any new ones. They're held until the helper's first poll after the restart, for up to 2 minutes, as the helper may still be backing off. Older or further messages are dropped, and so are all of them if the Minecraft server is down when the catch-up runs (the bot can't know whether it was up while the bot was away). Worked out in A8e's third part (`src/minecraft/catchUp.ts`): Discord's docs list a channel's messages newest first but don't say which ones `after` picks, so it asks for 100 (the most) after the later of the last relayed id and 5 minutes ago, sorts them, and keeps the oldest 20 members' messages (still open: A8h didn't post more than 20 messages over a restart); the live relay skips anything at or before the last relayed id, so a message both fetched and delivered live goes once; the caught-up messages are queued together and the helper paces them into the game, and drops them if the server is down, as the bot doesn't know the server's state yet (the helper's part). From review: the announcement records its own message id as the last relayed, so after a moved chat the catch-up starts no earlier than it; live messages held meanwhile are counted against the rate as they arrive, and wait at most 10 s; and each caught-up author's member is fetched once (Get Guild Member), as the API's messages don't carry it and the cache is cold after a restart.
- **Settings while the VM is away**: the helper keeps the bridge's last settings (server name, prefix, colour, default and per-player pictures) in a cache file beside the config (`mcbridge.settings.json`, A8e: sent with each connect answer by `src/minecraft/bridgeSettings.ts`, checked field by field by `src/minecraft/bridge/settings.ts`, tagged with the bridge's id, written to a temporary file and renamed), so Minecraft to Discord posts keep their name and pictures while the bot is down. Linked players' pictures are **not** cached: links stay on the VM only (0007), so while the bot is down a linked player gets the server's default. The dashboard's server name wins over the config's `serverName`, which is only the first value and the fallback before the first connection.
- **One helper per bridge**: connecting gives the helper a session id, a lease that lapses after 60 s without a poll (counted from the end of the last one). A new connection with the same secret takes the lease over, and the old session's next request is answered 409, after which that helper stops relaying until it's restarted, with one alert ("another mcbridge took over this bridge"). So a helper restarted after a crash takes over at once, and two copies can't both relay (`CASESTUDY.md` §2 again): the older one stops.
- **Retries**: on a network error or a 5xx, the helper backs off (1 s, doubling to 60 s), and it honours a 429's `Retry-After` header. A request sent again is sealed again (a new IV), as the bot refuses an IV it has seen. A 401 means the secret was regenerated or the bridge removed, so it stops calling the bot until restarted, with one alert, instead of polling in a loop. A 403 backs off instead (changed in A8e's fourth part): the endpoint never sends one to a well-formed request, and Cloudflare can for a moment, which shouldn't stop a helper until someone restarts it; an unsealed 409 is a failure too, as anyone on the way could send it.
- **Endpoint safety**: every request and response body is sealed with AES-256-GCM (`node:crypto` on both ends, so `mcbridge` stays dependency-free) under two keys derived from the secret with HKDF, one per direction, so a sealed reply can't be sent back as a request ([decision 0009](../decisions/0009-dashboard-on-hono.md)). That proves a request came from the paired helper and hides it from Cloudflare's edge, which decrypts HTTPS (decision 0008); the secret itself never crosses the wire. A sealed body carries a timestamp and a random nonce: the bot refuses one outside a 5-minute window or already seen in it (replay), and answers a helper whose clock is off with its own time, so the helper can correct for it. The bridge's id is sent in the clear and bound into the seal. Each bridge's requests are rate-limited before anything is decrypted. It shares the dashboard's HTTPS and has no login session of its own: the secret is the only credential.
  Worked out in A8d's second part (`src/minecraft/bridge/seal.ts`, used by both ends): the secret is 32 random bytes, base64url in the config, and each key is HKDF-SHA256 of it with no salt (the secret is already uniformly random) and `mcbridge v1 request` or `mcbridge v1 response` as the label. A body is `{ v, bridge, iv, box }`: a random 12-byte IV, which is also the nonce the bot remembers, and the ciphertext with GCM's 16-byte tag. The sealed plaintext holds the time and the message. The tag covers the version, the direction, the bridge's id, the route, and for a response the IV of the request it answers, so a sealed body can't be moved to another bridge or route, and a captured reply can't be given to a later request. The time is checked apart from opening, so a request from a helper whose clock is off still opens, and the bot answers it sealed with its own time rather than in the clear, where anyone on the way could fake it. Nonces live in memory until they'd be stale anyway, and a restart forgets them, so anything sealed before the bot started is refused as stale too: a request captured before a deploy can't be replayed after it, and a helper that sealed one just before gets the bot's time and seals again. The routes (next) limit a request body's size before reading the envelope, as the rate limit counts requests, not bytes. The wire format is pinned by a test, as helpers already running elsewhere must keep working; a change that isn't compatible bumps `v`.
  Worked out in A8d's third part, the endpoint (`src/minecraft/helperRoutes.ts` and `helperHub.ts`): two routes on the dashboard's server, `POST /minecraft/connect` (answers `{ session }`) and `POST /minecraft/poll` (sends `{ session }`, answers `{ messages }`, at most 50 at a time). The body must be `application/json`, which also keeps it clear of Hono's CSRF check (that check treats a POST with no `Content-Type` as `text/plain` and refuses it with a 403, so the helper must send it). The checks run cheapest first: 240 requests a minute per address; at most 16 KiB (Hono's `bodyLimit`, which refuses by `Content-Length` before reading, or counts the bytes of a body sent without one); a well-formed envelope; 120 a minute per bridge, keyed by the envelope's id before it's looked up; then the lookup and the seal. An unknown bridge and a forged seal get the same 401, and a replayed request a 400. Those answers are in the clear, as nothing proves who's asking yet; every later one is sealed, the 409 too, so someone on the way can't send a helper a fake "taken over" that would stop it until it's restarted (they could still send a fake 401, which no seal can prevent). A session that lapsed (60 s after its last poll ended, with none open) or that the bot doesn't know (it restarted) gets 410, and the helper connects again; 409 is only for a session another helper has replaced while that one is still live, so a helper taken over by one that has since died can connect again. The helper routes skip the dashboard's per-visitor page limit (60 a minute): a held poll is answered as soon as a message comes, so a busy channel means about a poll per message. A poll whose helper hangs up (`@hono/node-server` 2.1 aborts the request's signal when the connection closes before the answer is sent, checked in its source and tested) is let go without taking any message. Held messages are capped at 200 per bridge, and each has its own hold time, 30 s by default, so the catch-up after a restart (2 minutes, decision 0010) can use the same queue. Shutdown answers held polls at once and keeps closing connections as they go idle, as `server.close()` closes only those idle when it's called, which would leave an answered poll's connection open until the 2 s cut-off. Regenerating or removing a bridge in the dashboard ends a poll already held at once (`HelperHub.end`, A8f's fourth part), as one held with the old keys would otherwise get chat for up to 50 s more; the helper connects again and is refused. Two costs, accepted for now: the per-bridge limit counts requests before the seal is checked, so anyone who sees a bridge's id (it's in the clear: Cloudflare's edge, or whoever holds the config) can use up that bridge's 120 a minute with junk and get its helper 429s, though either could already block the helper outright; counting failed opens apart from sealed requests would close it, at the cost of an AES-GCM open per junk request. And delivery is at most once: a message leaves the queue when a poll is answered, so an answer lost on the way (a connection that died unnoticed, a 502 or 524 from Cloudflare) loses its messages; A8e can have each poll acknowledge the last answer if that shows up in practice.
  Worked out in A8d's fourth part, pairing (`src/minecraft/pairing.ts`, which A8f's pages call): every check comes before a webhook is made, so a refusal leaves nothing behind. Who may pair is the server's owner or the allowed role, not in timeout. The server name follows the helper's own rule (`serverNameProblem` in `config.ts`). Both channels are text or announcement channels, as a forum channel takes a webhook's posts only into a thread. The member can see each and manage its webhooks, checked again on regenerate since the config holds the webhook URLs. The bot has View Channel and Manage Webhooks in each and Read Message History in the chat channel. Chat and alerts may share a channel, with two webhooks all the same. A refused second webhook deletes the first. The webhooks are named "Minecraft chat" and "Minecraft alerts", not after the server, as Discord holds a webhook's name to its nickname rules; the audit log's reason names the server and the member. Regenerating deletes the webhooks the row held at the moment the new ones are saved, read and replaced with no `await` between, so two regenerations at once leave no live webhook unrecorded; an old webhook Discord won't delete (anything but 10015, already gone) is returned for the page to name, as it still posts. The helper's config accepts `bot` (`url`: https, or http on 127.0.0.1 or localhost; `secret`: the 32 bytes, never quoted in an error) so the config pairing hands over loads; it's unused until A8e.

#### Writing into Minecraft: options

| Option | Verdict |
|---|---|
| **RCON (the server's remote console, a TCP port) running `tellraw @a <component>`** | **Chosen.** A vanilla server has it built in. It works with any launcher, panel or container, as reading the log does. |
| Typing into the server process's console (stdin) | That only works if `mcbridge` starts the server itself, which gives up "any launcher", and a container's console isn't the host's. |
| A plugin or mod | None exists for a vanilla server (as in 0005) |
| `say` instead of `tellraw` | It shows `[Server]` as the speaker and can't style the Discord name. |

Facts checked on 2026-11-21 (minecraft.wiki: RCON, Server.properties, Commands/tellraw, Text component format):

- `server.properties`: `enable-rcon=true`, `rcon.password` (with a blank password, RCON doesn't start), `rcon.port` (default 25575), and `broadcast-rcon-to-ops` (default true: whether operators see the output of RCON commands). Changing these needs a server restart.
- **RCON is not encrypted**, and the password goes over the wire in clear text. No setting binds RCON alone to localhost, and the wiki doesn't say whether it follows `server-ip`. So the setup guide says: never forward 25575 on the router. In Docker, publish it as `127.0.0.1:25575:25575`. Whether the owner's image enables RCON, and how it sets the password, couldn't be checked from its docs; the end-to-end test checks it.
- Packets: little-endian `int32` length, request id and type, then an ASCII payload (so the helper sends only ASCII: every non-ASCII character in the component, accents and emoji included, is written as a `\uXXXX` escape, which SNBT strings accept since 1.21.5; to confirm on 26.3 in A8f) ending in a null byte, then one more null byte. Type 3 logs in; the server answers with the same id, or with -1 if the password is wrong. Type 2 runs a command. A command can be at most 1446 bytes (the wiki flags that number "outdated?"; A8a measures it on 26.3). A reply can be split over several 4096-byte packets. `tellraw` has no output, so the helper never needs to put a split reply back together.
- Text components have been SNBT since 1.21.5. The wiki's own examples include JSON-style ones with quoted keys, and those are valid SNBT. So the helper builds the component with `JSON.stringify`, which quotes and escapes everything a Discord user types: they can't break out of the string and run a command. Whether 26.3 accepts it gets checked end to end.
- Whether `§` formatting codes inside a component's `text` are applied is unclear (the wiki says both yes and no). The helper strips `§` and control characters.
- Whether the server logs `tellraw` output in `latest.log` isn't documented. If it does, the line would look like `System chat: [Discord] …`. The anchored join, leave and chat patterns can't match that (`[` can't be in a player name), so a Discord user can't fake a join or a chat line, and the message isn't relayed back to Discord. If it's logged without `System chat: `, the line starts with the prefix, so the prefix must never look like the start of a chat or join line: it can't contain `<` or `>`, can't start with `[Not Secure]`, and can't start with a character a name can contain (validation below). The sender's name and text come after it, so they can't move the line's start. A fixture for it follows once the end-to-end test shows the real line.

#### The relay

- **What is relayed**: messages in a bridge's chat channel, plain or replies (`type` 0 and 19), with text or attachments. Skipped: messages with a `webhook_id` (the bridge's own posts and any other webhook), messages from apps (`author.bot`), and system messages (pins, joins, boosts).
- **How it looks in game**: the prefix in its colour (by default `[Discord]` in Discord's blurple, `#5865F2`), the sender's server nickname (else display name, else username), then the text in white. Mentions of users, roles and channels become `@name`, `@role` and `#channel` (the bot's cache knows them all). Custom emoji `<:name:id>` become `:name:`. Each attachment becomes `[image]` or `[file]`, and a sticker becomes `[sticker]`. A reply gets `(reply to Name)`. Line breaks become spaces, so one message is one chat line. The bot sends the helper plain text and names; the helper builds the `tellraw` command. It strips `§` and control characters, writes non-ASCII as `\uXXXX`, and cuts the text with `…` so the whole command fits the RCON limit.
- **Rate**: at most 5 messages a second into the game; more are dropped. Worked out in A8e's first part (`src/minecraft/relay.ts`): counted per one-second window, so up to 10 can arrive across a window's edge; a message is recorded as the last relayed once it's queued, so one still queued when the bot restarts is lost and not caught up (a few milliseconds while a helper polls); and the client caches no message (`src/core/clientOptions.ts`), so chat from servers without a bridge isn't held in memory. Discord's slowmode on the channel is the server owner's tool for a busy channel.
- **While the server is down**: messages are dropped, not queued. With the relay on, the stop message gets a second line: "Messages sent here won't reach the game until it's back." A crash logs no `Stopping server`, so then nothing says so; the "Crashed" alert (if crash reports are set up) is the sign, and that's accepted.
- **RCON settings** come from the server's own `server.properties` (`enable-rcon`, `rcon.port`, `rcon.password`), which sits beside `logs/` (found from `logPath`; a `serverPropertiesPath` key overrides it). They're read again at each server start, as the server reads them only then. It's a Java properties file, so the parser decodes its escapes (`\:`, `\=`, `\uXXXX`, line continuations). If the file can't be found, or `enable-rcon` is false, or the password is blank, the relay stays off, with one alert naming the fix. It also stays off, with an alert, if `rcon.password` is short (under 12 characters once the file's escapes are decoded; the exact rule, worked out in A8e's fifth part and accepted by the owner on 2026-11-25: under 12 code points, fewer than 5 different characters, or letters made only of common words such as `minecraft`, `password`, `changeme`, `admin`, `rcon`, `server`, `qwerty`, `letmein`) or a well-known default such as `minecraft` or `password`: RCON sends it unencrypted, and a forwarded RCON port gives anyone the server's console. Host `127.0.0.1`. An optional `rcon` key in the config (`host`, `port`) overrides them: for Docker, where the published port may differ from the one inside the container, and for a `server-ip` that keeps RCON off `127.0.0.1`. `online-mode` comes from the same file.
- **RCON connection**: it opens once the log shows the server is up (`Done (…)!`, or the startup scan finding it running; when the scan can't tell, it tries anyway) and closes at `Stopping server`. The scan's answer, once only logged, now starts it (A8e). If the connection drops, it reconnects with backoff (1 s, doubling to 60 s). A wrong password stops trying until restart, with one alert. A message that can't be sent is dropped after one retry. Each command times out after 5 s. Built in A8a with one refinement: only a command cut off by a dropped connection is retried, not one that timed out, as a lagging server has most likely received it and will still run it, so a retry would show it twice in game.

#### Opting in: the announcement

When a bridge's helper is first active (any sealed request to the endpoint; at pairing until the owner changed it on 2026-11-24, below), the bot posts once in its chat channel through the bridge's webhook: "Messages posted in this channel now also show in game on **Survival**, under your server nickname. Posting here means you're OK with that. If you play on **Survival**, you can link your account in the dashboard to choose the picture shown with your Minecraft chat here." `bot.db` records the channel it was posted in. **Nothing is relayed from a channel until the announcement there is recorded**, and moving the chat to another channel announces again. The owner's call (2026-11-24, A8e's second part, `src/minecraft/announcement.ts`): posting when the helper is first active rather than at pairing means it comes when chat starts to flow and not for a config that's never used, and the same place covers a moved chat and a post Discord refused (tried again at most every 10 minutes; not for a webhook that's gone, until regenerated). A refused post's log line names its status and Discord's message, never the error itself, whose URL holds the webhook's token. The dashboard also asks the server owner to announce the relay ahead of time and to say it in the channel's topic.

#### In the dashboard

| Page | Who | What |
|---|---|---|
| Add a Minecraft server | The Discord server's owner, or the allowed role | Picks the chat and alerts channels, makes the webhooks, gives the config to download (see Pairing) |
| Bridge settings | The Discord server's owner, or the allowed role | Server name (1 to 80 characters, no `clyde` or `discord`), prefix, colour (a picker of Minecraft's 16 named colours, or `#rrggbb`), default picture (`generated`, `skin` or `none`), per-player pictures (`generated`, `generated:N`, `skin`, `none`), channels, regenerate the secret, remove the bridge, remove any member's link |
| Who may change settings | The Discord server's owner only | Sets or clears the allowed role |
| My Minecraft accounts | Any member | Links a Minecraft name (below), chooses its picture with a preview of each option, unlinks |

- **Who counts**: the Discord server's owner (`guild.ownerId` from the bot's cache) or a member holding the allowed role. This is checked on the server for every change. That follows the owner's rule rather than Track D's Manage Server default.
- **Channels**: the bot checks the member has View Channel and Manage Webhooks in each channel picked (`channel.permissionsFor(member)`), so nobody can aim the relay at a channel they can't see. It also checks it has Read Message History itself in the chat channel, which catching up after a restart needs (decision 0010). Removing a bridge or changing its channels deletes only the webhooks the bot made for it.
- **Prefix**: 1 to 24 characters from a safe set (letters, digits, spaces, and `[ ] ( ) { } - . : | * # ! ~`), starting with one of the punctuation characters, and not starting with `[Not Secure]`. It has no `<` or `>`, so it can't make a relayed line look like a player's chat or a join, in game or read back from the log.
- **No picture links** from the dashboard. A member who wants a custom picture sets it as their Discord picture and chooses `discord`. Links stay possible only in the host's config file, which the host's owner controls.

#### `/minecraft avatar` and `/minecraft link`, when the dashboard can't be reached (the owner's calls, 2026-11-22)

The dashboard runs in the bot's process, but it can be unreachable while the bot is up: its hostname, its certificate, or the tunnel in front of it. So the bot also has two slash commands. `/minecraft link name: server:` starts linking, answering privately with the same code the dashboard gives (below). `/minecraft avatar choice: name: server:` is for linked members:

- `choice`: `discord`, `skin`, `generated` or `default`, as fixed choices.
- `name`: autocompletes the member's linked names, and is needed only with more than one.
- `server`: autocompletes the Discord server's bridges, and is needed only with more than one.

Replies are ephemeral, both commands work only in a server, and each calls the same function the dashboard's page does, as the plan's thin-command convention asks. Without a link, `avatar` says to run `/minecraft link` first. If the bot itself is down, neither the commands nor the dashboard work. Like any command, they reach users when the deploy re-registers commands.

#### Linking a Discord member to a Minecraft player

A display name proves nothing (anyone can set their nickname to `Steve`), so the member proves it from both sides:

1. In the dashboard, or with `/minecraft link name:Steve` (answered privately), the member gets a code: "Type `!link 482913` in game chat within 10 minutes."
2. In game, Steve types it. The helper sees `<Steve> !link 482913` in the log. That's trustworthy, as chat matching is anchored: only Steve can produce a line from `<Steve>`. The text must be exactly `^!link (\d{6})$`. The helper sends the bot the name, the code, Steve's UUID from this run's `UUID of player … is …` line, and `online-mode`.
3. The bot accepts it only if the code is the one it gave this member for that name on this bridge (the name compared without case; the code used once, within 10 minutes; voided after 5 wrong tries for that name, so a modified helper can't guess its way through a million codes), the UUID is a Mojang one (version 4), and `online-mode` is `true`. Without a UUID from this run, the answer is "log in again and retry". It stores the link (Discord user id, name, UUID) and the helper answers Steve alone with `tellraw Steve`.
4. While a bridge is paired, a `!link …` line is never relayed to Discord. `!link` reports count against the bridge's rate limit. A member may link several names (alts). A name has at most one link, and linking it again replaces the old one. Codes live only in the bot's memory: a restart throws them away, and the member asks for a new one.

#### Which picture a player gets

1. A linked player's own choice, while they're still in the Discord server **and** they logged in with the linked UUID this time. So a name that changed hands, or a server switched to offline mode, doesn't carry someone else's picture. A link whose member has left the Discord server, or whose account was deleted, is deleted when a lookup gets Discord's Unknown Member or Unknown User error (codes 10007 and 10013, checked in Discord's docs, 2026-11-24; Unknown User added by the owner, 2026-11-24), never on a network error, a 5xx or a rate limit, so it doesn't outlive their membership. Fetching one member needs no privileged intent (checked in Discord's docs, 2026-11-24: only listing members does). `discord` is their picture in that Discord server (per-server picture, then user picture, then Discord's default). The bot looks it up when the helper reports them joining, so it's never stale for long. A linked `skin` or `generated` goes through `avatarFor` (`avatars.ts`) like the config's.
2. Otherwise, the bridge's pictures setting: their per-player entry, then the default (the owner's call, 2026-11-22). A value set in the dashboard wins over the config file's, until it's reset there.

#### Storage (`src/minecraft/storage.ts`, decision 0004)

Migration 4 (to version 5), additive, worked out in the PR that added it (A8d's first part; the column comments are in `core/database.ts`):

- `minecraft_guild_settings`: guild, allowed role. Per server rather than per bridge, as "Add a Minecraft server" already needs it before the first bridge exists.
- `minecraft_bridges`: a random 128-bit id (sent in the clear and keying the per-bridge rate limit, so it mustn't be guessable), guild, chat and alerts channels, webhook ids and tokens, two keys derived from the secret (one per direction, so a sealed reply can't be sent back as a request), server name, prefix, colour, default picture (null: the config's), announced channel, last relayed message id (for catching up after a restart; it only moves forward).
- `minecraft_bridge_pictures`: bridge, player name, picture.
- `minecraft_links`: bridge, player name (one link per name), Discord user, UUID, chosen picture. Linking a name again keeps its picture only for the same member and account. UUIDs aren't unique: after a rename the old name's row stays until someone links that name, so a link is looked up by name and then checked against the login's UUID, never by UUID alone.

No foreign keys: SQLite enforces them only with a per-connection pragma, off here, so `storage.ts` deletes a bridge's rows together in one transaction.

When the bot leaves a server (`GuildDelete`), that server's bridges, pictures and links are deleted and its secrets stop working. A bridge whose channel is deleted, or whose webhook is deleted by hand, shows as broken in the dashboard until its channels are picked again. The new tables go into `__resetForTests` in `core/database.ts`. Webhook tokens in `bot.db` are secrets, like the token in `.env`. If a second Minecraft feature with its own tables arrives (`/minecraft status` needs none), storage splits into one file per feature, as decision 0004 says.

#### The helper's config

What the dashboard hands over:

```jsonc
{
  "serverName": "Survival",
  "logPath": "",                                   // the one value filled in on the host (or by init)
  "webhooks": { "chat": "https://discord.com/api/webhooks/…", "alerts": "https://discord.com/api/webhooks/…" },
  "bot": { "url": "https://shrimp-fried-rice.alexle.dev/minecraft/", "bridge": "…", "secret": "…" }
}
```

Optional, as today: `crashReportsDir`, `ignorePatterns`, `avatars` (starting values; the dashboard's win), plus `serverPropertiesPath` and `rcon` (refused without `bot`, as unknown keys are). The file now holds a secret and webhook URLs, so the guide asks for `chmod 600` (on Windows, the default user-profile permissions). If it leaks, someone can post in the bridge's channels and receive its chat; regenerating the secret and the webhooks in the dashboard revokes both.

#### Privacy

- Posting in a bridge's channel is how a member opts in to their name and messages showing in game, announced once by the bot and in the channel's topic.
- Chat passes through the VM in memory only: never stored, never logged. The console logs counts and errors, not text. On its way it crosses Cloudflare's edge, which decrypts HTTPS before the tunnel carries it to the VM ([decision 0008](../decisions/0008-dashboard-hostname-and-https.md)), but the helper's messages are encrypted end to end on top ([decision 0009](../decisions/0009-dashboard-on-hono.md)), so Cloudflare sees only that a helper connects, when and how much.
- Linking ties a Discord account to a Minecraft player, which 0005's reasoning avoided. Here only the player can create it, by acting on both sides. Unlinking, or the bot leaving the server, deletes it. It's stored in `bot.db` on the VM (decision 0007).

#### Can be built now (before the dashboard)

Self-contained helper parts that don't depend on how the two ends meet:

- **A8a. RCON client** (`rcon.ts`, `node:net` only): login, running a command, a wrong password, timeouts, a dropped connection, reconnecting. Tested against a fake RCON server listening on port 0 inside the test.
- **A8b. `tellraw` builder and `server.properties` reader**: `toMinecraft.ts`, a pure function from plain text, a name and the settings to a command (stripping `§` and control characters, `\u` escapes, `JSON.stringify`, the byte limit). Plus `serverProperties.ts`, the escape-decoding parser. Both pure and tested. Done, with these details: the builder also refuses a prefix or colour the dashboard wouldn't accept (`isPrefix` and `isColour`, for the dashboard to share), shows `?` for a name with nothing left after cleaning, strips bidi controls too (so a message can't reorder how its line reads), and cuts by grapheme so an emoji is never split. The reader decodes the file as UTF-8, falling back to ISO-8859-1, as the server does (minecraft.wiki, checked 2026-11-22). A missing key is the server's default (`enable-rcon` false, `rcon.port` 25575, `online-mode` true). A present boolean is true only if it reads `true` in any case, as Java's `Boolean.valueOf` (recalled in review as the server's parser, not checked), which is also the safe side for linking. A port that isn't a whole number is the default (the wiki), and one outside 1 to 65535 turns the relay off as `bad-port` rather than guessing. Both are still unchecked (A8h didn't reach them).
- **A8c. The `!link` line**: classifying `<Name> !link 123456` as its own event, with the UUID and `online-mode` beside it. Until a bridge is paired the helper still posts it as chat, as today, so nothing changes for a one-way bridge. Small changes to `classify.ts` and `bridge.ts`, tested from fixtures. Done, with these details: any chat text starting `!link` in any case (then a space, or nothing) is a `link` event, its code set only for exactly `!link` and six ASCII digits, so a paired bridge keeps a mistyped code out of Discord too. `createBridge` takes an optional `link` (`report`, and `onlineMode` read from `server.properties` by the caller), given only once paired (A8e); the report carries the player's UUID from this run's login line, or none after a restart. A code in the backlog read at startup is never reported, as it may be long used.

Each ships switched off: nothing reaches RCON until pairing exists.

#### After D0 and D1

- **A8d. The bot's endpoint and storage**: the migration, `src/minecraft/storage.ts`, pairing, the long-poll route (decision 0009), rate limits, holding messages for 30 s, refusing a second helper, `GuildDelete` clean-up, and deleting a link whose member has left (on Unknown Member or Unknown User only).
- **A8e. The relay**: the bot reading bridge channels (`GuildMessages` and `MessageContent` intents; Message Content is privileged, and a bot that asks for it before it's switched on is refused at login, which would fail the deploy's login check and leave production down. The owner switched it on for both the production and the local-dev app on 2026-11-22; check it's still on before this merges, and the same PR updates the README's Local Setup, which says the bot needs no privileged intents, and `ORACLE_CLOUD_DEPLOYMENT.md`, as E2 does for Server Members) and the helper's side: the `bot` config key, connecting, RCON on start and off on stop, the announcement, the stop message's extra line, the settings cache, refusing a weak RCON password, and catching up after a bot restart (decision 0010). The helper's connection is done (`src/minecraft/bridge/botClient.ts`, A8e's fourth part, started by `main.ts` once the helper could run `tellraw`, as connecting announces the relay): it connects, long-polls with its session, passes on chat (skipping kinds it doesn't know), connects again on 410, stops until restarted on a sealed 409 or a 401 (not on a 403, which Cloudflare can send for a moment; an unsealed 409 is anyone's, so it's a failure), waits out a 429's `Retry-After`, backs off from 1 s doubling to 60 s on anything else, and corrects for its clock from the bot's sealed time. From review: a `bot.url` without its trailing slash still reaches `/minecraft/…`; a callback that throws is logged and the loop goes on, as an unhandled rejection would end the helper; a connect answered without a session backs off; and polls answered at once with nothing (a bot shutting down) are at least 1 s apart. Pairing's config now names the bridge (`bot.bridge`), which every sealed request carries: it was missing, found here. `src/minecraft/bridge/gameRelay.ts` (A8e's fifth part) reads `server.properties` at each server start (beside `logs/`, or `serverPropertiesPath`), refuses RCON's password if weak, connects RCON (127.0.0.1 and `rcon.port`, or the config's `rcon` host and port), sends chat as `tellraw @a` one command at a time, each at least 1/5 s after the last, in order (at most 50 waiting, none older than 10 s by its turn), and drops chat while the server is down, waiting chat included; `online-mode` is null (unknown, which linking takes as offline) until a read succeeds and after one fails; each way RCON is off gets one alert naming the fix, never quoting the password. A8e's last helper part wires them in (`bridge.ts`'s `game` option, `main.ts`): with `bot`, the helper starts the connection and the game relay; the log's start line and the startup scan (unless it says the server is stopped) read `server.properties` and connect RCON, and the stop line adds "Messages sent here won't reach the game until it's back." while two-way chat is on, then disconnects; RCON not connecting for 2 minutes posts one alert naming where it tried (`rcon.ts`'s `onUnreachable`), and a taken-over or refused helper posts one alert saying what to do. `!link` lines stay chat until the bot can take link reports (A8f). The bot's side of A8e is done (reading channels, the announcement, the catch-up); the helper's side must also pace the chat it gets into the game, at most 5 a second in order rather than dropping (a catch-up hands over up to 20 at once), and drop chat while the server is down, caught-up chat included, as the bot doesn't know the server's state.
- **A8f. Dashboard pages, `/minecraft link` and `/minecraft avatar`**: before any linking code can be issued, the helper reports `!link` lines to the bot instead of posting them as chat (A8e left them as chat, as the bot had no route for them): a report route on the bot, and `main.ts` passing `createBridge` its `link` option (reporting through the bot connection, with `onlineMode: () => game.onlineMode() ?? false`, as unknown counts as offline). Then: adding a bridge, settings (regenerating replaces the secret and both webhooks), who may change them, My Minecraft accounts (linking, pictures with previews), and the command with its two subcommands (`src/minecraft/commands/minecraft.ts`), with the README's Commands section. The report route is done (`POST /minecraft/link`, `src/minecraft/linking.ts`): it answers with the text the helper shows the player with `tellraw <player>`, so the helper needs only to send the report and show the answer, and one of its own when the bot can't be reached. Reports share the bridge's 120 requests a minute with polls, so on a busy bridge one can get a 429: the helper waits out `Retry-After` and sends it again while the code still lasts, rather than dropping it. The helper's side is done too (`src/minecraft/bridge/linkReports.ts`, `botClient.ts`'s `report`, `gameRelay.ts`'s `tell`), giving up after a minute so the player isn't left waiting. Whatever gives codes (the dashboard page, `/minecraft link`) limits how often a member may ask, as `LinkCodes` holds every code given for 10 minutes and caps nothing itself. My Minecraft accounts is done too (`/servers/:guildId/minecraft/accounts`, a fourth access level, `member`, decision 0014): a member's own links, unlinking, and codes, at most 5 per account per 10 minutes. Choosing a linked name's picture there is done too, with previews (skin previews only on request, as they load from mc-heads.net; the owner's call, 2026-11-30). Sending linked players' pictures to the helper is done too (`POST /minecraft/joined` at each login, answered from `src/minecraft/linkedPictures.ts`; `link-changed` queued when a link or its picture changes; kept in memory only by `src/minecraft/bridge/linkedPictures.ts`). The two commands are done too (`src/minecraft/commands/minecraft.ts`, one file per subcommand in `src/minecraft/subcommands/`): they use the running dashboard's `LinkCodes` and per-account limit (`runningLinking()`), so their codes are the ones reports are checked against and the limit is shared, and `link` answers that linking isn't available while the dashboard's server is off.
- **A8g. Docs**: `docs/MINECRAFT_BRIDGE.md` (pairing, `enable-rcon` and a password in `server.properties`, Docker's `rcon` override, the announcement and channel topic, file permissions, and how to fix a password the helper refuses as weak) and the README's Features.
- **A8h. The owner's end-to-end test**, against a test channel and the vanilla 26.3 server: whether `tellraw` accepts the JSON-style component, whether accents and emoji arrive intact, the real command limit, whether RCON drops a read holding two packets and uses UTF-8 (the client assumes both, from review), whether `tellraw` output is logged and how, whether `§` is applied, whether the owner's Docker image enables RCON, pairing, the relay surviving a bot deploy (with messages posted during it caught up), whether a post sent directly with the webhook URL (no `allowed_mentions`) can ping `@everyone`, linking, each picture choice on desktop and mobile, and the settings permission check. Done 2026-12-01; the results are in the roadmap.
- **A8i. `npm run mcbridge -- init`** (optional): finds `logs/latest.log` and `server.properties` when run in the server's folder, offers to turn `enable-rcon` on with a random password long enough for the helper's rule (taking effect at the server's next restart, which it says), and writes `logPath` into the downloaded config. Done 2026-12-02, also looking in a `data` folder for Docker (the owner's call).

Settled by the owner (2026-11-22): an unlinked player gets their per-player picture before the default; `/minecraft avatar` and `/minecraft link` are fallbacks for when the dashboard can't be reached; and Track D's D0 and D1, with the rest of A8, come ahead of Track B, so the Minecraft work comes first. No open questions left.

### Steps

- **A1. Parser and classifier.** `formats.ts`, `parseLine.ts`, `classify.ts`, `alertGate.ts` with fixture-driven tests. No I/O.
- **A2. Fixtures from the owner's real log.** Adjust patterns and the ignore list to match. A1 and A2 went in one PR, with decision record 0005.
- **A3. Tailer.** Tested against temp files: append, truncate, delete and recreate, partial lines. Done (#44).
- **A4. Sender.** Tested with a stubbed `fetch`: batching, 429 handling, mention suppression, truncation, the username fallback. Done (#45).
- **A4b. Player avatars** ([above](#player-avatars-confirmed-by-the-owner-2026-11-21)). Done: `avatars.ts`, skins from mc-heads.net by the UUID logged at login (by name when it never saw the login line; a generated picture on an offline-mode server), 10 placeholder pixel-art heads in `assets/mcbridge-avatars/`, `generated` by default. Tested end to end by the owner on desktop and mobile (2026-11-21).
- **A5. `main.ts`, config, `npm run mcbridge`, the `.gitignore` entry.** Manual end-to-end test against the owner's server and a test channel. Done (#46), except the end-to-end test, which is the owner's (the helper needs a real webhook and server): `docs/MINECRAFT_BRIDGE.md` step 5.
- **A6. `docs/MINECRAFT_BRIDGE.md`**, with the README's Features, Project Structure and Available Scripts updated in the same PR. Done (#47; Available Scripts went in with A5, which added the script).
- **A7. Crash reports.** A new file in `crashReportsDir` posted as an alert (the Events table). Done: polled every 5 s, posted once its size holds still, through the alert gate (a crash loop posts once, then a count; never held back by the per-minute cap), with the report's `Description:` and exception and its file name. Reports there at startup aren't posted. Tested end to end by the owner with a real vanilla report from the game client (2026-11-21).
- **A8. Discord to Minecraft chat** ([above](#discord-to-minecraft-chat-a8)), with decisions 0006 and 0007. Through the bot and set up in the dashboard, so it waits for Track D's D0 and D1. A8a to A8c (the RCON client, the `tellraw` builder and `server.properties` reader, the `!link` line) can be built before it.

### A-later (not planned in detail)

- `/minecraft status` in the bot, using a Server List Ping to the server's public address. Needs no helper.
- The helper reporting events to the bot: comes with two-way chat's endpoint ([A8](#discord-to-minecraft-chat-a8)).

---

## Track B: Collection tracker

### Shape

Two generic commands: `/collection`, for members, and `/collectionadmin`, for mods. A server can hold several named collections, created by mods at runtime. "FF14 Mounts" is simply the first one a mod creates; nothing in the code is specific to FF14 or to mounts.

The owner's calls on reviewing this track (2026-12-04):

- The code is its own area, **`src/collections/`**, not `src/ffxiv/collections/`, as nothing in it is specific to FF14.
- **No member import** from the spreadsheet: only the catalog (`name,category`) is imported, and members tick their own items.
- The **dashboard** gets a collections page (the members × items grid, and members ticking their own items) in place of B6's multi-select menus, which hold 25 options each and get clumsy past about 100 items.
- Added to the commands: an optional **`category`** on `view` and `list`, **`/collectionadmin item edit`**, and **`/collection leave`** with **`/collectionadmin member remove`**. `/collection needs` stays.

Discord's limits this track relies on, checked 2026-12-04 against docs.discord.com (application-commands, receiving-and-responding, and message's embed limits): a command may hold subcommand groups and subcommands side by side, one level deep, at most 25 per level; an autocomplete answer has at most 25 choices, each name and string value 1 to 100 characters, within the 3 s every interaction's first answer has; an attachment option's object carries `url`, `size` and `filename`, with `content_type` optional, so the import checks the size and parses the file itself; an embed has at most 25 fields, 256 characters a field name, 1024 a value, and 6000 characters across a message's embeds.

Vocabulary used below: a **collection** (for example "FF14 Mounts") holds **items** (for example "Kirin"), grouped by **category** (for example "Extreme Trials"). An **entry** records that a member has an item.

### Framework changes needed first

Autocomplete support is already on `main` (#22). `Command.autocomplete`, the routing in `src/core/events/interactionCreate.ts` ahead of the cooldown with a failure logged, and `getFocused`/`respond` in `test/mockInteraction.ts` all exist, and `/reminder`'s label autocomplete (`test/reminders/commands/reminderAutocomplete.test.ts`) is the pattern to follow.

`test/mockInteraction.ts` has what the track needs: `getRole` came with E1 (`/recruit config`), and a focused-option *name* (for commands with more than one autocomplete option), `getSubcommandGroup` (B4's `item`, `entry` and `member` groups) and `getAttachment` (B4's import) with B2.

### Schema

One new migration appended to `MIGRATIONS` in `src/core/database.ts` (decisions 0002 and 0004), not new `CREATE TABLE IF NOT EXISTS` statements. The tables are new, so the change is additive and needs no reset. Follow the existing conventions: snake_case columns, and a hand-written interface per table, changed in the same commit as its columns.

As built in B2 (migration 7), with three changes from the sketch below: `collections.created_at` and `collection_members.joined_at` (so who needs an item is listed longest-standing first), no default on `category` or `sort_order` (storage always sets them: `Other` for an empty category, and the next number), and an index on `collection_entries (user_id)` for leaving a collection.

```sql
CREATE TABLE collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,                    -- display name, e.g. 'FF14 Mounts'
    name_key TEXT NOT NULL,                -- lower-cased, trimmed
    UNIQUE(guild_id, name_key)
);

CREATE TABLE collection_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collection_id INTEGER NOT NULL,
    name TEXT NOT NULL,                    -- display name
    name_key TEXT NOT NULL,                -- lower-cased, trimmed; used for uniqueness and autocomplete
    category TEXT NOT NULL DEFAULT 'Other',-- e.g. 'Dawntrail Extreme Trials'
    sort_order INTEGER NOT NULL DEFAULT 0,
    UNIQUE(collection_id, name_key)
);

CREATE TABLE collection_members (
    collection_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (collection_id, user_id)
);

CREATE TABLE collection_entries (
    item_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    obtained_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,              -- who made the change; differs from user_id when a mod edits
    PRIMARY KEY (item_id, user_id)
);
```

- A row in `collection_entries` means "has it". Removing the row means "does not have it".
- `collection_members` exists so a member with nothing obtained still appears in "who needs this". A member is added on their first change or by `/collection join`.
- Deleting a collection must delete its items, members and entries; deleting an item must delete its entries. Do it with deletes inside one transaction, tested. The alternative, `ON DELETE CASCADE`, needs `PRAGMA foreign_keys = ON` on every connection. That pragma can't be set inside a transaction (where migrations run), and it changes the behaviour of the whole connection for one feature.
- Cap collections per server and items per collection (for example 10 and 500), in the collections' own storage module, as `MAX_REMINDERS_PER_GUILD` is in `src/reminders/storage.ts`.
- Every storage function that takes an id from a member also takes the server's id, and finds nothing in another server: an autocomplete value or a web form's field is only what was sent.
- A category typed in another case joins the existing one (`dawntrail trials` → `Dawntrail Trials`). Categories are listed in the order of their first item, so an import keeps the spreadsheet's order.

Where the code goes: a feature storage module, `src/collections/storage.ts`, which imports the handle from `src/core/database.ts` (decision record 0004). `__resetForTests()` in `src/core/database.ts` clears the new tables. `src/collections/lookup.ts` turns an option's value into a collection or item (below) and builds the autocomplete choices, for both commands and the dashboard.

### Commands

Both are guild-only (`setContexts(InteractionContextType.Guild)`).

`/collection` has **no** `setDefaultMemberPermissions`, because every member uses it, and each of its subcommands changes only the caller's own entries.

| Command | Behaviour |
|---|---|
| `/collection add item` | Marks an item as obtained for you. Autocomplete lists items you don't have. |
| `/collection remove item` | Unmarks it. Autocomplete lists items you have. |
| `/collection view [collection] [member] [category]` | Embed of obtained and missing items grouped by category, with a count such as 14 / 32. Anyone may view anyone. |
| `/collection needs item` | Lists members who still need that item. Not in the original request; included because it is what the spreadsheet is used for when planning farm runs. Drop it if unwanted. |
| `/collection join [collection]` | Adds you to a collection with nothing obtained. |
| `/collection leave [collection]` | Takes you out of a collection, with your entries in it. Confirm first. |
| `/collection list [collection] [category]` | Shows a collection's items by category. |

`/collectionadmin` sets `setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)`. The owner can grant it to a mod role in Server Settings → Integrations, which needs no code. (From D2a-4a, decision 0025, that role also needs a moderator or admin role in the server settings.) Its replies are ephemeral, except an export's attachment, which goes only to the caller anyway.

| Command | Behaviour |
|---|---|
| `/collectionadmin create name` | Creates a new collection in this server. |
| `/collectionadmin rename collection name` | Renames a collection. |
| `/collectionadmin delete collection` | Deletes a collection and all of its data. Confirm before deleting. |
| `/collectionadmin item add collection name category` | Adds an item to a collection. |
| `/collectionadmin item edit item [name] [category]` | Renames an item or moves it to another category, keeping everyone's entries. |
| `/collectionadmin item remove item` | Removes an item and everyone's entry for it. Confirm before deleting. |
| `/collectionadmin item import collection file` | Bulk-adds items from a CSV attachment (`name,category`). This is the "expandable" path. |
| `/collectionadmin entry add member item` / `entry remove member item` | Changes another member's entry. Records the mod in `updated_by`. From B7, a change pings the member in the open, refused where they can't see the channel ([decision 0023](../decisions/0023-moderator-changes-ping-the-member.md)). |
| `/collectionadmin member remove member [collection]` | Takes a member out of a collection with their entries, for someone who left the server: without the Server Members intent the bot isn't told. From B7, pings the member as `entry` does, except for a member no longer in the server, told to the moderator alone (decision 0023). |
| `/collectionadmin export [collection]` | Replies with a CSV attachment: one row per member, one column per item. |

Keeping the generic commands pleasant to use:

- **`item` autocomplete searches every collection in the server.** Its value is the item's ID, and its label adds the collection name only when the server has more than one collection (`Kirin (FF14 Mounts)`). So `add`, `remove` and `needs` never need a separate `collection` argument.
- **`[collection]` is optional wherever it appears in brackets.** With one collection in the server it defaults to that one. With several and none given, reply asking the caller to pick.
- `collection` is also an autocomplete option, since collections are created at runtime. So is `category`, offering the collection's categories while still taking a new one typed in.
- A member can type a name and send it without picking a choice, so `execute` takes either an id or an exact name (`resolveItem`, `resolveCollection` in `lookup.ts`). A name held by items in several collections asks the member to pick one from the list.
- Autocomplete is not a security boundary. `execute` must re-validate that the item ID belongs to the caller's server, and that the target on `/collection` is the caller.

### Display

- Put the embed builder in its own module as a pure function, like `src/reminders/statusEmbed.ts`.
- Discord limits: 1024 characters per field value, 25 fields, 6000 characters per embed. Split a long category across several fields. If the whole list does not fit, show missing items in full and obtained items as counts per category; if it still does not fit (500 items can't), cut it with "…and N more" and point to the `category` option.
- Any reply that names another member sets `allowedMentions: { parse: [] }` so nobody is pinged.

### Importing the existing spreadsheet

The database is on the VM, so the import is a Discord command taking a CSV attachment, not a local script.

The catalog half is settled: `/collectionadmin create name:FF14 Mounts`, then `/collectionadmin item import` with `name,category`.

The member half is skipped (the owner's call, 2026-12-04): members tick their own items, with the commands or on the dashboard's collections page (B6).

### Steps

- **B2. Feature storage module** (`src/collections/storage.ts`) with the migration, its tests (delete cascade in a transaction, caps, `__resetForTests`), and `src/collections/lookup.ts`, shared by B3, B4 and the dashboard, so those two can be built side by side. (B1, autocomplete, shipped in #22.)
- **B3. `/collection`**: add, remove, view, join, leave, needs and list, and the embed builder, with tests. Based on B2.
- **B4. `/collectionadmin`**: create, rename, delete, item add, edit, remove and import, entry add and remove, member remove, and deleting a server's collections when the bot leaves it (as `src/minecraft/events/guildDelete.ts` does), with tests. Based on B2, beside B3.
- **B5. `/collectionadmin export`**, after B4. Names come from the bot's member cache (no Server Members intent, and a call per member would queue behind the reminders), so the CSV also carries each member's ID; cells a spreadsheet would run as a formula start with `'`.
- **B6. The dashboard's collections page** (the owner's call, 2026-12-04, in place of `/collection edit`'s multi-select menus): every member's progress on a collection, and the signed-in member ticking their own items, live. The dashboard's first React page, so it comes as a series, B6a to B6f, [below](#b6-the-dashboards-collections-page).
- Each of B3 to B6 updates the README's Commands, Features and Project Structure in its own PR. The README retitle (the bot is no longer only posture and hydration) goes in E1, the first PR with a non-reminder feature, with `CASESTUDY.md`'s Overview sentence to match.

### B6: the dashboard's collections page

Planned with the owner on 2026-12-04, after B5. The owner's calls, each with its record where it shapes more than this page:

- The page is a **React app in TypeScript, built with Vite**, in `web/`, built in GitHub Actions and served by Cloudflare at **`shrimp-fried-rice.alexle.dev/app`**, the dashboard's own hostname, so it loads while the bot is down; its data comes from the bot under `/api/` ([decision 0019](../decisions/0019-dashboard-pages-in-react-at-app.md)). The bare address stays Hono's landing page until it moves to React, later. Today's Hono pages stay as they are.
- It updates **live**, over **server-sent events** from the bot ([decision 0020](../decisions/0020-live-updates-over-server-sent-events.md)).
- **Items as rows**, grouped by category, and members as columns: a game's update adds rows to its category rather than widening the table, and the newest items, the ones being farmed, don't end up off to the right.
- **Every member's progress** on the page, not only the grid.
- Members by **their name in the server**; one the bot doesn't know right now is **"Unknown member"**. **Members' usernames** (not their IDs, which the page doesn't show) show only to the server's owner, the roles they choose, and Manage Server if they turn it on (off by default), as a **column of the member summary** ([decision 0021](../decisions/0021-who-sees-usernames-on-the-collections-page.md)).
- **Moderators editing other members' entries stays out of B6**, with the catalog: both stay `/collectionadmin`'s until D2.
- A plain member sees a server in the dashboard's list where it has a collection, as where it has a bridge.
- **No development hostname yet**: each part is tried on the live dashboard after its deploy. One is on the roadmap's Later list.

What the page shows, at `/app/servers/:guildId/collections/:collectionId` (`/app/servers/:guildId/collections` lists the server's collections, and goes straight to the only one):

- **The member summary**, first: a row per member with their count (14 / 32) and share, most complete first, with a search and the first 100 rows then "show more" (B6f); the username column for those who may see it (decision 0021), with a copy button.
- **The grid**: items as rows in the collection's order, under their category's heading; the signed-in member's own column first, then everyone's at 10 members or fewer, else up to 10 the member pins (B6f). The item names and the member's own column stay in place while the rest scrolls, sideways on a phone. Each item row ends with how many still need it, the page's `/collection needs`.
- **Filters**, in the browser: a category, "only what I'm missing", and a search by item name.
- **Live**: a tick on the page, `/collection add` or `remove`, a moderator's `/collectionadmin entry`, an item added or renamed, or a member joining or leaving, shows on every open page within about a second. The page shows when its stream is down.
- The members are the collection's (`collection_members`). A signed-in member who hasn't joined sees the page read-only, with a **"Join this collection"** button; ticking unlocks once they've joined (the owner's call, 2026-12-06: no rows for a member until they opt in, except a moderator's `/collectionadmin entry add`, which pings them, [decision 0023](../decisions/0023-moderator-changes-ping-the-member.md)). The commands keep joining on use, as typing one is the member's own act. Names come from the bot's member cache (`displayName`: the server nickname, else the Discord name). One not in the cache is "Unknown member", numbered by their place among all the collection's members in the order they joined, so a number doesn't shift when another unknown member becomes known.

Ticking:

- The signed-in member, once joined, ticks or unticks in their own column; a batch from a member who hasn't joined is refused (`403`, `not-joined`), and `applyEntryChanges` no longer joins. The page shows the change at once and saves ticks in batches, at most one every 5 s, and at once when the page is hidden or closed. The arithmetic: the account's limit is 30 requests a minute (`USER_REQUESTS_PER_MINUTE`), counted on every request, the stream's opening, its reconnects and the reload after each included; batches take at most 12 of them, leaving room for a second tab or a reconnect or two. If that proves tight on the live dashboard, `/api/` writes get an allowance of their own. A batch that fails is undone on the page, with the reason.
- A batch says what changed (`obtained` and `missing` item IDs), not the whole column, so a change made meanwhile elsewhere (a command, another tab) isn't undone by a stale page.
- The bot checks the member afresh with Discord ([decision 0012](../decisions/0012-dashboard-checks-server-access-itself.md)), that each item is in this collection in this server (an ID from the page is no more trusted than autocomplete's), and applies the batch in one transaction with `updated_by` the member; an item deleted since is skipped and counted. A new `applyEntryChanges(guildId, collectionId, userId, obtained, missing, now)` in `src/collections/storage.ts` does it. From B6f, only for a member who has joined: it no longer joins them (B6c's test that a first batch joins the member changes with it, as the owner's call of 2026-12-06 changes the behaviour).

Routes, all in `ROUTE_ACCESS` behind the server guard, as `/servers/:guildId` is:

| Route | Access | What |
|---|---|---|
| `GET /api/servers/:guildId/collections` | `member` | The server's collections, with item and member counts |
| `GET /api/servers/:guildId/collections/:collectionId` | `member` | The page's data: categories, items, members (names, usernames only for those who may see them), entries |
| `POST /api/servers/:guildId/collections/:collectionId/entries` | `member` | A batch of the member's own ticks; JSON, its `Origin` checked (decision 0019) |
| `GET /api/servers/:guildId/collections/:collectionId/events` | `member` | The page's stream (decision 0020) |
| `POST /api/servers/:guildId/collections/:collectionId/join` | `member` | The Join button: joins the signed-in member with nothing obtained, as `/collection join`; its `Origin` checked, a fresh check with Discord, refused in timeout (B6f) |
| `GET`/`POST /api/servers/:guildId/collection-settings` | `owner` | Who sees members' usernames (decision 0021) |

**Names after a restart** (was open; the owner's call, 2026-12-05: B6c names members from the cache alone, behind one function, and the request by ID is a PR of its own after a probe on the dev bot. Discord's docs, read again that day, still say nothing of whether a request by ID needs the intent; Get Guild Member over REST needs none, but is one call per member). The member cache is empty after every restart, deploys included, and fills only as members use the bot, so right after a deploy most of the grid would read "Unknown member", not only those who left. B5's export gets away with it because its ID column names everyone; the page shows no IDs, and usernames to few. The alternative: when the page's data is read, ask Discord for that collection's members in one request by ID (`guild.members.fetch({ user: ids })`, the gateway's Request Guild Members, at most 100 a reply), cached for a few minutes; members it doesn't return have left, and only they show as "Unknown member". The docs say the Server Members intent is needed to request the *whole* list and say nothing of a request by ID, so that's tried on the dev bot first; if it needs the intent, the page keeps the cache. Recommended: the request by ID, decided before B6c.

The series, each PR deployed and tried on the live dashboard before the next:

- **B6a. The decisions and this plan** (decisions 0019 to 0021). Docs only. Done (#127).
- **B6b. The site's setup**: `web/` (React, Vite, TypeScript `~6.0`, Vitest with a DOM environment), CI's `test` job and `scripts/check.sh` building and checking it, the `deploy` job publishing it with Wrangler after the bot, only when `web/` changed, and restarting the bot only when something outside `web/` changed, each compared with what it last deployed (decision 0019), Wrangler's config (the routes `/app` and `/app/*`, `base_path`, the fallback) in the repository, `_headers` with `/app`'s Content-Security-Policy, and a shell page that says whether the bot is reachable (`GET /health`, which gains the bot's version, so the app can ask for a reload after a deploy). A test that no route of the bot's starts with `/app`. CLAUDE.md and the README; `ORACLE_CLOUD_DEPLOYMENT.md`, which has the tunnel's setup, gains the Worker's. The owner's side is done (2026-12-04): the Cloudflare account is on the free plan, with no payment method, and an API token (Workers Scripts Edit, Workers Routes Edit and Account Settings Read; the account and the `alexle.dev` zone only; no IP filter; an expiry date) and the account's id are the `production` environment's secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, so only the approval-gated `deploy` job reads them. Which permissions `wrangler deploy` needs isn't documented: if the first publish is refused, the owner adds User → Memberships → Read to the token. Done (2026-12-05), with two choices made in building it: the bot's last deployed commit is recorded on the VM (`~/.shrimp-bot-deployed`) and the site's as each publish's message in Cloudflare (`ORACLE_CLOUD_DEPLOYMENT.md`, sections 9 and 14); and the version is `/health`'s `Bot-Version` header, compared with the first one a page saw ([decision 0022](../decisions/0022-reload-when-the-bot-changes-under-an-open-page.md)).
- **B6c. The page's data**: the `/api/` guard, the two `GET` routes and the `entries` route with `applyEntryChanges`, one `Origin` check on all of `/api/*`'s writes, and names (the open question above). Tests: every route as a non-member and logged out, every write with a foreign `Origin`, a plain member's data carrying no username or ID, a batch's items checked against the collection, a stale batch not undoing a change made meanwhile. Done (2026-12-05), with names from the cache alone (above), usernames for the server's owner until B6e, the `/api/` routes with the pages' access levels in `ROUTE_ACCESS` (`member` here; the guards and the route-access tests choose JSON by the path, so B6e's settings routes are `owner` and fall into the same tests; the owner's call, 2026-12-05, over an `api-` level of their own), and a member in timeout reading the page but refused ticks (403, `timed-out`), as Discord refuses them `/collection add` (the owner's call, 2026-12-05, over following decision 0014, which lets them reach their own Minecraft accounts).
- **Names after a restart**, a PR of its own: a probe on the dev bot of `guild.members.fetch({ user: ids })` without the Server Members intent (with the owner's OK, as it logs in with the local `.env` token), then, if it works, the page's names asked of Discord by ID, at most 100 a reply, cached for a few minutes, and only those it doesn't return shown as "Unknown member"; if it needs the intent, the cache stays. Done (2026-12-05). The probe, on the dev bot with production's intents (no Server Members): in two servers (23 and 5 members), one request each named the owner and the bot with display name and username, and Discord's `not_found` listed a real account outside the server and a made-up id; 43 and 504 ms; no `RATE_LIMITED`. Run again by the owner the same day with a member who is neither owner nor bot: named too (38 ms). Not probed: more than 100 ids in one request (the servers are too small). Sized for the owner's larger server (2026-12-05: likely added once features are ready, up to 3000 members): `src/core/memberNames.ts` asks 100 ids a request, at most 20 requests a minute across servers (each is a gateway event; Discord allows 120 a minute per connection, and discord.js holds every send past 115 until the minute is up, so more would time out and delay the bot's other gateway sends), keeps each answer 10 minutes, shares one refresh per server, and a page waits for it at most 1.5 s, under the dashboard's 2 s grace at shutdown; past the budget the bot's cache names who it can. Discord's limit of one request a server every 30 s (changelog, 2025-08-14) is for the whole member list only, not by id. The Server Members intent, which would keep names current and allow loading the whole list, was weighed and left for E2, which needs it anyway, in a record of its own.
- **B6d. Live updates**: the notifier in `src/core/`, collections' writes telling it (commands and the dashboard alike), the `events` route with its comments, caps per account and in all (in place of the per-minute count for opening one), a rights re-check once a minute per stream at a random offset, a `restarting` event and varied `retry` at shutdown, and the page's 30 s fallback when its stream keeps failing (CLAUDE.md's and the README's shutdown notes). Done (2026-12-05), with two choices made in building it: the stream sends the page's data when it opens, rather than the page loading it first, so a change between the two isn't missed and a reconnect costs no account request; and the page's client (`web/src/liveData.ts`) counts a stream that sends nothing within 15 s as failed, the case of Cloudflare holding events back. The caps are 4 streams an account and 100 in all. Tried live by the owner on 2026-12-05 with `curl -N` and a session cookie, as no page opens a stream until B6f: a `/collection add` arrived as a `page` event through Cloudflare, and the stream stayed open for over an hour, past Cloudflare's 125 s.
- **B6e. Who sees usernames**: the migration, its storage, and the owner's settings page (React, at `/app/servers/:guildId/collection-settings`), with its `GET`/`POST` routes, a deleted role taken off the list on the role delete event, and an "Unknown member"'s username asked of Discord by ID (Get User) for those who may see it, at most once per user per hour, tried on the dev bot first. Three PRs (2026-12-05): **the setting**, the migration, storage, the right (`seeUsernames`, from the guard's fetch, so a change reaches a page within the 30 s answer), the `GET`/`POST` routes and the role delete event, done; **the settings page**, React at `/app/servers/:guildId/collection-settings`, done (2026-12-05; the path matched by hand rather than with a router library, and nothing links it until B6f); and **Get User** for an "Unknown member", after a probe on the dev bot with the owner's OK. The probe (2026-12-06, REST only, no gateway session, with the owner's OK): `GET /users/<id>` with the dev bot's token answered the server owners (a shared server), Discord's system account and an ordinary account the owner named that shares no server with the bot, with username and display name, in 108 to 187 ms; a made-up id answered 404, code 10013 "Unknown User", in 87 to 100 ms. Discord's docs (read the same day) state no shared server, intent or scope for it. Every user id shared one rate-limit bucket, `X-RateLimit-Limit` 30, `Remaining` counting down across different users, so a cap per user doesn't bound it alone; its window wasn't measured (`Reset-After` grew from 1 to 6.5 s over 8 calls), and whether a 404 counts against it differed between the two runs, so the design counts every call. 404s aren't among the invalid requests (401, 403, 429) Discord restricts at 10,000 in 10 minutes. Done (2026-12-06): `core/usernames.ts`, at most 10 a minute across servers, each kept an hour, sharing the page's 1.5 s wait with the names.
- **B6f. The page**, revisited with the owner on 2026-12-06 for a server of up to 3000 members. What changed: the grid's columns are the collection's members, who opt in (the page's Join button, the commands), not the server's, so a large server likely means tens of columns, not thousands; the rest bounds the cost if a collection does grow. Measured on generated data (500 items, half ticked at random): the page's data was 262 KB at 150 members (41 KB gzipped) and 4.5 MB at 3000 (735 KB), `JSON.stringify` 0.5 to 9 ms, so the cost is the streams each rebuilding the page, not the size alone. The owner's calls, 2026-12-06:
  - **One read per change, shared by the streams**: each change to a collection is read at most twice (with and without usernames, decision 0021), and each stream wraps it with its own `you` (`{"you":3,"page":…}`), so a burst costs two reads however many streams are open, in place of a read per stream. It keeps to decision 0020: what each stream sends is still worked out for its viewer, and nothing is queued per stream. Over sending only what changed (sequence numbers, recovery after a missed event) and over a longer delay with more listeners.
  - **Each member's ticks as a bitset**: base64 over the items' order, about 84 characters a member for 500 items whatever they've ticked, so about 20 KB at 150 members and 400 KB at 3000, in place of B6c's ID lists (nothing reads B6c's format yet). Whether Cloudflare compresses `text/event-stream` on the free plan isn't checked.
  - **The grid**: the member's own column first; at 10 members or fewer, everyone's column; past that, up to 10 the member pins from the summary, kept in the browser per collection. The summary lists everyone, most complete first, with a search and the first 100 rows then "show more"; each item row keeps how many still need it. Filters stay in the browser (a category, "only what I'm missing", a search by name): filtering on the bot would cost a request a change against the account's 30 a minute, and reopen the stream. Over a virtualised full grid, which needs a library (a runtime dependency) and still isn't readable at 150 columns.
  - **The Join button** (above), its route, and ticks refused until joined.
  - Done (2026-12-07) in **one PR**, the owner's call that day over the two below. Two choices made in building it: only a stream's read after a change shares a build, and only one made since that change (`changeCount` in `core/liveUpdates.ts`, `dashboard/sharedReads.ts`), so page loads, a stream's opening read and a re-read after the viewer's rights changed build afresh, and a username Discord answered late is there at the next read (B6e); and the database is read before the wait for names, so a shared build outlasting its streams at shutdown touches nothing after the database closes. Pins are kept in the browser by the member's name, as the page has no IDs.
  - **Two PRs**, as planned before the owner chose one (the owner asked for fewer where sensible): **B6f's data**, the bot only (the shared reads, the bitsets, the join route, ticks refused until joined; restarts the bot); then **the page**, the site with the one bot change that links it (the summary, the grid and its pins, filters, the stream, the Join button and ticking in batches; `/servers` listing a server with a collection for a plain member and linking the page; publishes the site and restarts the bot), with the README's Features and the dashboard's section, the roadmap's Done entry and its Next up item. If the page's diff is too large to review, ticking splits off.
- **B7. A moderator's change pings the member** ([decision 0023](../decisions/0023-moderator-changes-ping-the-member.md), the owner's calls of 2026-12-06): `/collectionadmin entry add`, `entry remove` and `member remove`, when they change something, reply in the open in the command's channel, mentioning only the member; refused, with nothing changed, where the member can't view the channel. `entry remove` stops joining a member who isn't in the collection (nothing to undo; today it joins them silently), and `entry add` joining one counts as a change, so it pings. Tried on the dev bot first: that a member picked in an option carries their channel permissions, that the reply needs no Send Messages, and a private thread, where View Channel follows the parent and a mention may add the member to the thread. The one exception: `member remove` for a member no longer in the server, removed with a private reply as now (the owner's call, 2026-12-06). Discord-side, apart from the page, so before B6f; the README's Commands.

### B8. Moderators' actions on the dashboard

Asked for by the owner on 2026-12-07, after [D2a](#d2a-server-settings), the server settings page, and ahead of the rest of Track D's D2 (editing in the dashboard): a server's moderators and admins ([decision 0025](../decisions/0025-server-settings-admin-and-moderator-roles.md)) do on the dashboard what `/collectionadmin` does, so they needn't type a command per change. Changes to another member's entries wait for a Save rather than applying on each tick, so the member is pinged once per Save, not once per item ([decision 0024](../decisions/0024-dashboard-moderator-edits-saved-and-noticed-once.md), which supersedes 0023 in part, for the dashboard). The owner's calls that day: the notice goes to a **notices channel** set once per server, first planned for collections alone and then made the server settings page's (D2a); the actions first went to Manage Server, then, with D2a, to **moderators** (members' entries) and **admins** (the catalog); **a member's entries first**, the catalog after.

What a moderator sees, on the collections page they already use:

- Each member's row in the summary, and each column in the grid, has **Edit** for a moderator (from the page's data: a `canModerate` flag beside `you`, from the 30 s answer). Editing a member's column makes its boxes tickable; each change is marked as pending (the box and a count, "3 changes for Alex"), with **Save** and **Discard**. One member at a time: opening another member's column with changes pending asks to Save or Discard first. Leaving the page with changes pending asks first (`beforeunload`).
- **Save** sends the batch; the page shows the outcome ("Saved, and Alex was told in #bot-notices"), or why it was refused, with nothing changed: no notices channel set (linking the setting), the bot can't post there, the member can't see it, the member left the server, the member list changed meanwhile, the moderator is no longer allowed. If Discord refuses the notice after the write, the change stands and the page says so, asking the moderator to tell the member (0023, 0024).
- **Take out of this collection**, beside Edit, with a confirmation naming how many items they have; noticed in the same channel, or silent for a member who has left the server (0023's exception).

On the bot:

- `POST /api/servers/:guildId/collections/:collectionId/members/entries` (`moderator`): `{ member: { place, joinedAt }, obtained: [ids], missing: [ids] }`. The member is named by their place in the page's members and when they joined, never an ID (decision 0021); the page's data gains each member's `joinedAt` for a moderator only, so a plain member's page is unchanged (one more shared build per collection, as usernames are). JSON only, bounded by `entriesLimit`, as the member's own `entries` route is. Checks, in order, before anything is written: the moderator afresh with Discord (decision 0012), the batch's shape as `readEntryChanges` reads a member's, the place and `joinedAt` resolved to the member once, the notices channel set and the bot's View Channel and Send Messages there, the member in the server and able to view it. Then one transaction, which checks again that that user is still a member (the checks above wait on Discord, so the members may change meanwhile), records `updated_by` the moderator on items marked obtained, skips and counts items not in the collection, and never joins anyone. A batch that changes nothing writes and posts nothing, and the page says so (decision 0024). Then the live update (decision 0020), and the message, its `allowedMentions` naming only the member, fitted to 2000 characters.
- `POST /api/servers/:guildId/collections/:collectionId/members/remove` (`moderator`): `{ member: { place, joinedAt } }`, the same checks except that a member no longer in the server is taken out without a notice.
- A notice's text is shared with the commands' where it can be (`src/collections/admin/helpers.ts`), so the two say the same; a dashboard notice lists every item changed.

The series, each deployed and tried on the live dashboard before the next:

- **B8a. Decision 0024 and this plan.** Docs only.
- **B8b. The notices channel on the settings page** (D2a's section, moved to B8 by D2a-3a): the text and announcement channels the admin may choose (those they can view and send in), naming a chosen one the bot can't view or send in; a channel of theirs (or none) saved, checked afresh; the page's section. Restarts the bot and publishes the site. Its own PR, ahead of B8c, which is the series' largest: the channel checks are tried live on the settings page, and B8c starts with a channel set. Done (2026-12-07): as `GET`/`POST /api/servers/:guildId/settings/notices-channel` rather than in `/settings`, as the admin's permissions in each channel need them fetched afresh, which the rest of the page shouldn't wait on; the checks in `src/settings/noticesChannel.ts`.
- **B8c. Editing a member's entries**: `canModerate` and `joinedAt` in the page's data, the route, the notice, and the page's edit mode with Save and Discard. Restarts the bot and publishes the site. If its diff is too large to review, the bot's half goes first. Split so (2026-12-08): the bot's half is done, restarting the bot only (`moderator`, a new access level; refusals as 409s with a reason the page can name; `joinedAt` beside the shared page rather than in its members, so a moderator's page adds no shared build; the Save's answer names no channel, as the moderator may not see it). The page's edit mode is done too (2026-12-08), publishing the site: another member's Edit is disabled while changes wait, rather than asking to Save or Discard in a dialog.
- **B8d. Taking a member out**, its route and button. Restarts the bot and publishes the site. Done (2026-12-08): the button in the edit bar of the member being edited, offered only with no changes waiting, rather than beside every Edit; the notice's text shared with `/collectionadmin member remove`.
- **B8e onwards. The catalog**, planned with the owner on 2026-12-08, when B8d was done: what `/collectionadmin`'s catalog subcommands do, for a server's **admins** (decision 0025). None pings anyone (removing an item or deleting a collection stays without a notice, as the commands are, until the roadmap's Later item about them is decided), so each applies on its own, deletes after a confirmation naming what goes, without the notices channel. The owner's calls that day:
  - **A Catalog page of its own**, `/app/servers/:guildId/collections/:collectionId/catalog`, linked from the collection page for an admin, rather than an edit mode on the collection page (which keeps its grid and B8c's moderator Edit as they are) or panels on the list page (500 items each). **New collection** goes on the list page. The list's and the page's data gain `canAdmin` beside `canModerate`, from the 30 s answer; each write checks the admin afresh (decision 0012).
  - **The export without the Member ID column**: the site sends no user IDs to anyone (decision 0021, unchanged); a member the bot hasn't seen is "Unknown member" with their place, as the page names them. `/collectionadmin export` keeps the IDs.
  - **Removing several items at once**: a box per item and **Remove N items…**, one confirmation naming how many entries go, one transaction, as an admin may need to undo a bad import; rather than one at a time, as `item remove` does.

  The storage has every write already (`createCollection` to `deleteItem`, `importItems`, `collectionCsv`), with its checks and live updates, except removing several items in one transaction. The routes are `admin`, JSON (but the import's and the export's files), behind the one `Origin` check, with refusals as 409s naming a reason, as B8c's are. The Catalog page reads a lean `GET …/collections/:collectionId/catalog` (the items, categories, how many members, and how many have each item, for the confirmations), not the collection page's members, and reads it again after each of its writes; it doesn't follow other admins' changes live, so one made meanwhile shows up as a refusal (gone, or a name taken) and a fresh read. Each PR restarts the bot and publishes the site, with the README's Features and the dashboard's section:
  - **B8e. The collections themselves**: `POST /api/servers/:guildId/collections` (create, `{ name }`), `…/:collectionId/rename` (`{ name }`) and `…/:collectionId/delete`; the catalog's read; `canAdmin`; New collection on the list page; the Catalog page with its name, Rename and Delete (confirming with how many items and members go), and the list of items read-only. A deleted collection's open pages already end with `not-found` (decision 0020). Split as B8c was (2026-12-08): the bot's half is done, restarting the bot only (delete answering `{ deleted }`, false if gone already, rather than 404; how many have each item left to B8f, whose confirmations need it), the page next, with the collections page offered to an admin before there's a collection, which the plan missed. The page is done too (2026-12-08), publishing the site and restarting the bot: the list stays put for an admin with one collection, rather than going straight to it, so New collection is there; a new collection opens its Catalog page.
  - **B8f. Items**: `…/:collectionId/items` (add, `{ name, category }`), `…/items/edit` (`{ item, name?, category? }`, an item's ID, which isn't a member's) and `…/items/remove` (`{ items: [ids] }`, up to the collection's 500, skipping those gone meanwhile, a new `deleteItems` in the storage); the page's Add, Edit in place, and the boxes with Remove N items…, the categories offered as `item add`'s autocomplete does. Split as B8e was (2026-12-08): the bot's half is done, restarting the bot only, with how many have each item in the catalog's read, left from B8e. The page is done too (2026-12-08), publishing the site only: the items as one table in the collection's order rather than by category, each with how many have it, so a box per item and one for all fit in one place.
  - **B8g. Import and export**: `…/:collectionId/import`, the file's bytes as `text/csv` up to `MAX_IMPORT_BYTES`, read as UTF-8 or refused as the command does, through `importCatalog`, answering with what was added and the rows left out by line; `GET …/:collectionId/export`, the CSV as an attachment named by `exportFileName`, a plain link, as `/api` is on the site's own origin. If its diff is too large to review, the export goes first. Split as B8e and B8f were instead (2026-12-09): the bot's half is done, restarting the bot only, the import answering the first 100 lines left out with the count of them all, and the export saying in an `Unnamed-Members` header how many it couldn't name yet (soon after a restart, a large collection's names take Discord a minute), so the page fetches the file rather than linking it, to say so. The page is done too (2026-12-09), publishing the site only, sending the file as `text/csv` itself (Excel on Windows types a `.csv` as `application/vnd.ms-excel`), which finishes B8.

Not tried yet, and to try on the dev bot or the live dashboard as each part lands: the bot's own permissions in a channel from `permissionsFor` on the bot's member, the member's own View Channel in the notices channel from `permissionsFor` on a member fetched for the Save (decision 0023 had it from the interaction), and a ping in a message the bot sends (rather than an interaction reply) reaching the member. Checked in B8c: a moderator's variant of the page adds no shared build (`dashboard/sharedReads.ts`), as `joinedAt` is sent beside the page. Tried live by the owner with B8c's Save and B8d's Take out (2026-12-08): the notice reaching the member, and the bot's and the member's permissions from `permissionsFor`; a member who has left the server is still to try.

### B-later: external data sources (optional, per collection)

The tracker above needs no external service. An outside source could help with two separate jobs, and the options differ for each. Any integration should be an optional add-on attached to one collection, because a generic collection (another game, anything hand-made) will never have one.

Checked on 2026-11-20: `https://ffxivcollect.com/api/mounts` answers, and each mount carries `name`, `patch`, `order`, `image`/`icon` and `sources` (`[{ "type": "Event", "text": "The Starlight Celebration (2026)" }]`), so `sources[].type` could give categories. Its terms of use, rate limits and character endpoints are **unverified**. The rest of this section is **unverified**, from memory.

Job 1, **filling the catalog** (the list of mounts, with categories):

| Source | What it offers | Trade-off |
|---|---|---|
| FFXIV Collect API | Mount list with how each is obtained (`sources`) | The first candidate; gives categories for free. |
| XIVAPI (v2) | Game data straight from the game's own tables: every mount's name, ID and icon | No "how to obtain" information, so categories would still be hand-assigned. |
| `xivapi/ffxiv-datamining` on GitHub | The same game tables as CSV files | No runtime dependency at all: download once, convert to an import CSV. Also no acquisition info. |
| Garland Tools / community wikis | Acquisition details | Unofficial or unstructured; awkward to parse and easy to break. |
| Hand-made CSV (the current plan) | Exactly the mounts the group cares about | Manual, but small for a curated list and works for any game. |

Job 2, **reading what a character owns** (so members link a character instead of ticking boxes):

| Source | What it offers | Trade-off |
|---|---|---|
| FFXIV Collect API | A character's owned and missing mounts by Lodestone ID | Depends on that site staying up and on the character's Lodestone profile being public. |
| Self-hosted Lodestone parser (for example `nodestone` from the XIVAPI project) | Reads the official Lodestone character pages directly | No third party in between, but the bot then scrapes Square Enix's site itself: slower, breaks when the page layout changes, and may be throttled from a cloud IP. Check whether it parses the mounts page at all. It would also be a runtime dependency, which is the owner's decision. |
| Manual entry (the current plan) | Always works, for any game | Relies on members keeping it up to date. |

There is no official Square Enix API. Every ownership source ultimately reads the Lodestone, so all of them fail for members whose profile is private.

Recommended fallback order if FFXIV Collect is not suitable: seed the catalog from a one-time CSV built from the datamining files or XIVAPI, and keep ownership manual. Only take on a self-hosted Lodestone parser if manual upkeep proves to be a real problem.

---

## Track C: Lodestone news and scheduled events

Decision record (in C2's PR): the bot fetches from an outside service (the Lodestone News API), and creates Discord scheduled events. Both are firsts for the bot.

### What it does

1. Polls the FF14 Lodestone for new posts and sends each one to a configured channel as an embed: title, link, summary, and header image where the post has one.
2. For maintenance posts, creates a **Discord scheduled event** covering the maintenance window, and updates it if the window changes.
3. For other dated announcements, lets a mod turn a post into a scheduled event with one click.

### Data source

| Source | What it is | Role |
|---|---|---|
| Lodestone News API (`lodestonenews.com`, community-run) | JSON per category, or all six in one answer (`/news/all`). Every item has `id`, `url`, `title` and `time` (ISO 8601, UTC); `topics` adds `image` and `description`; `developers` adds `description`; **`maintenance` adds `start` and `end`** (ISO, UTC), **but only in English and German** (C0, below). | Primary. Structured maintenance times are what make automatic events practical. |
| Official Lodestone Atom feeds (`https://<locale>.finalfantasyxiv.com/lodestone/news/news.xml`, `topics.xml`) | Square Enix's own feeds, 20 entries each, in every locale. Each entry has the title, the post's URL (the same ID as the API's), published time, category, an image, and **the post's whole body as HTML**. No structured maintenance times. | The source of post bodies (C5), matched to the API's items by URL; fallback for posting news. |
| Scraping Lodestone HTML | The pages themselves | Last resort; breaks when the layout changes. |

Put the source behind a small interface (`fetchItems(category, locale) -> NewsItem[]`), so the fallback, or a feed for a different game, can be added without touching the poller.

What the 2026-11-20 sample showed about maintenance posts, which the rules below rely on:

- Small maintenances are common: Mog Station, Online Store, the Lodestone, the Companion app, the Forums.
- A change to a window arrives as a **new post with a new ID**: "All Worlds Maintenance (Nov. 9-10): Follow-up" moved the end from 10:00 to 09:15, and "…: Completed Early" did the same for the Lodestone. Different maintenances can share exactly the same window (the All Worlds and Companion app follow-ups did), so matching a follow-up by overlapping window alone would edit the wrong event. Match on the title with the suffix after the last `:` removed, **and** an overlapping window.
- Emergency maintenance says so in the title ("Companion App Emergency Maintenance").

**Checked 2026-12-12 (C0)**, fixtures in `test/ffxiv/lodestone/fixtures/` (its README says what each shows):

- **Categories:** `topics`, `notices`, `maintenance`, `updates`, `status` and `developers` (the developers' blog) all answer, 20 items each (`limit` 1 to 20). `feed` mixes the first five, with a `category` field. `/news/all` answers all six at once, so the poller makes **one request per locale** a poll.
- **Locales:** `na`, `eu`, `fr`, `de` and `jp`. An unknown one (`uk`) silently answers NA's items, so the bot checks the locale itself.
- **IDs are per locale:** the same post has another ID and URL in each. The developers' blog's IDs are tag URIs (`tag:na.finalfantasyxiv.com,2026:/blog//6.3910`), not hashes, so an ID is stored as text of any length.
- **Maintenance times by locale:** `na` and `eu` had `start` and `end` on 20 of 20, `de` on 19 of 20 (one title's date written "1. Dec." had none: the service reads them from the post, and can miss), **`fr` and `jp` on 0 of 20**. The bodies (Atom) do give the times, in Paris time and (unlabelled) Japan time, in each language's wording.
- **Times can be wrong, not only missing:** `de`'s "Wartung des Lodestone (9-10. Nov.): Früher Abgeschlossen" ends (09:45) before it starts (11:00 the same day), and `na`'s "The Lodestone Maintenance (Nov. 9-10): Completed Early" starts at its base post's end (01:00), where `eu` gives 11:00 the day before, so the two windows only touch. `eu` and `na` also differ on one other start by 20 minutes. C3 checks that an end is after its start, and counts windows that touch as overlapping.
- **Follow-ups by language:** a suffix after the last `:`, trimmed, in English, German and French (e.g. "Follow-up", "Late Completion Time", "Completed Early", "Folgenews", "Späterer Abschluss", "Suite", "durée prolongée", numbered "Follow-up 2"; French writes ` : ` or `:`). Japanese has no `:` and words the title differently ("終了時間変更のお知らせ", "延長のお知らせ"). The title-stem rule above holds for every `eu` follow-up; it fails on 1 of 6 in `na` only by a space ("The Lodestone Maintenance(Nov. 9-10)"), which comparing with spaces collapsed fixes; and on **4 of 7 in `de`**, whose follow-ups shorten the title, drop the brackets or write the date another way ("Wartung aller Welten (7-8. Dez.): Folgenews" for "Wartung aller Welten aufgrund des Umzugs des ozeanischen Datenzentrums (7-8. Dez.)").
- **The API can miss a post:** `na`'s and `jp`'s Atom feeds each had a notice no category of `/news/all` had ("Ceremony of Eternal Bonding Reservation Restrictions", Dec. 8); 19 of 20 feed entries matched. Perhaps one the service skips; either way the API isn't a complete list of the feed.
- **`/news/maintenance/current`** groups current maintenance by kind: `companion`, `game`, `lodestone`, `mog`, `psn`. Empty on the day checked, so its items' shape is unknown; a hint for the events filter if it holds up.
- **`/news/posts/<id>`** answers one item, without a body.
- **Terms** (its Postman documentation, linked from the site): **non-commercial use only**; open source encouraged, not required; **attribution linking to Lodestone News is "greatly appreciated"**. No rate limit is stated. The data is fetched from the Lodestone **every 10 minutes**, at :05, :15, :25 and so on ("subject to change"), and served through Cloudflare with a `Cache-Control: max-age` that runs out at the next scheduled refresh, so polling more often than every 10 minutes gains nothing.
- **Where a body comes from:** the official Atom feed of the same locale, matched by the post's URL. It covers notices, maintenance, status and updates (`news.xml`) and topics (`topics.xml`); not the developers' blog. A post that has left the feed's 20 entries has no body, and C5 falls back to the button for it. No Lodestone page is scraped.

### Layout

**Changed (2026-12-11):** no `src/ffxiv/commands/lodestone.ts`: Lodestone is set up on the FFXIV page in `/app` ([`ffxiv-page.md`](ffxiv-page.md)), its routes in the dashboard. Wherever this track says `/lodestone`, read that page's Lodestone section.

```
src/ffxiv/lodestone/
  source.ts          # NewsSource interface + NewsItem type
  lodestoneNews.ts   # primary source client: fetch with timeout, normalise to NewsItem
  poller.ts          # timer, shared fetch per locale, fan-out to subscribed servers
  newsEmbed.ts       # pure embed builder
  maintenanceEvents.ts  # decide create / update / skip for scheduled events
src/ffxiv/lodestone/storage.ts  # tables below (a feature storage module, per decision 0004)
src/ffxiv/commands/lodestone.ts
```

### Polling

- A check in `src/core/scheduler.ts`'s list (passed from `src/core/events/ready.ts`), which gives it one run at a time (a poll that finds the last one running skips it), logging of a run that throws, and an `AbortSignal` that `stopScheduler` aborts. The scheduler polls every 60 s, so the check fetches only when its own period has passed since the last fetch; if that proves awkward, give the scheduler a per-check interval then (the refactor left a general poller until C2 needs one).
- **Shutdown:** `stopScheduler` already **waits for a fetch or post under way** before `src/core/shutdown.ts` destroys the client and closes the database; the check stops its batch when its signal is aborted. Nothing may touch the database after it closes.
- Poll every 10 minutes, a few minutes after the service's refresh (:05, :15, …), with one `/news/all` request **per locale in use**, then fan out to every subscribed server. Never fetch per server (the owner, 2026-12-12; [`ffxiv-page.md`](ffxiv-page.md)'s calls on C0).
- Set a request timeout (`AbortSignal.timeout`) and a generic `User-Agent`. A failed fetch logs and waits for the next tick.
- A send Discord refuses for good (the channel is gone, missing permissions) follows the scheduler's rule: it must not be retried every tick. A deleted channel removes or disables that subscription and shows it in `/lodestone list`.
- **No backlog flood**: when a server subscribes, it receives only posts that appear after that moment. When the bot first sees a category, it records the current items as seen without posting them.
- Record each delivery per server so a restart mid-batch neither repeats nor skips a post.

### Schema

**Changed (2026-12-11):** [`ffxiv-page.md`](ffxiv-page.md) adds `news_subscriptions.enabled INTEGER NOT NULL DEFAULT 1` (a paused category, rather than deleting it) and `news_guild_settings.moderators_see INTEGER NOT NULL DEFAULT 0` (the moderators' read-only toggle) to C2's migration, and the settings are set on the FFXIV page, not by a command.

**Built differently (2026-12-12, C2):** the tables as built, and why, are in [`ffxiv-page.md`](ffxiv-page.md)'s C2 entry and beside the migration in `src/core/database.ts`; `news_events` and the settings for events and announcements come with C3 and C4.

One new migration appended to `MIGRATIONS`.

```sql
CREATE TABLE news_subscriptions (
    guild_id TEXT NOT NULL,
    category TEXT NOT NULL,                -- topics | notices | maintenance | updates | status | developers
    channel_id TEXT NOT NULL,
    mention_role_id TEXT,                  -- optional role to ping
    created_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, category)
);

CREATE TABLE news_guild_settings (
    guild_id TEXT PRIMARY KEY,
    locale TEXT NOT NULL DEFAULT 'na',
    events_mode TEXT NOT NULL DEFAULT 'off',  -- maintenance events: off | all_worlds | game | everything
    announcement_events TEXT NOT NULL DEFAULT 'manual',  -- other announcements: off | manual | auto
    data_center TEXT                          -- optional, e.g. 'Aether'
);

CREATE TABLE news_items (
    id TEXT NOT NULL,
    locale TEXT NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    published_at INTEGER NOT NULL,
    first_seen_at INTEGER NOT NULL,
    PRIMARY KEY (id, locale)
);

CREATE TABLE news_deliveries (
    guild_id TEXT NOT NULL,
    news_id TEXT NOT NULL,
    PRIMARY KEY (guild_id, news_id)
);

CREATE TABLE news_events (
    guild_id TEXT NOT NULL,
    event_id TEXT NOT NULL,                -- Discord scheduled event ID
    news_id TEXT NOT NULL,                 -- the post that created it
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    origin TEXT NOT NULL,                  -- maintenance | auto | manual
    corrected INTEGER NOT NULL DEFAULT 0,  -- 1 if a mod changed the times of an auto-created event
    dismissed INTEGER NOT NULL DEFAULT 0,  -- 1 once a human deletes the event; never recreate
    PRIMARY KEY (guild_id, event_id)
);
```

`news_guild_settings` has a row from the first `/lodestone` setting, with no row meaning the defaults. Don't repeat the `guild_settings` quirk the roadmap's Later lists, where a missing row has to be handled as `NULL` in a `LEFT JOIN`: read the settings in code with the defaults applied, or insert the row on subscribe.

Prune `news_items` and `news_deliveries` older than a few months so the tables stay small.

### Commands

**Replaced (2026-12-11):** Lodestone is set up on the dashboard only, on an FFXIV page in `/app`, with no `/lodestone` command; [`ffxiv-page.md`](ffxiv-page.md) says where each setting below goes. The table stays as the list of what the page must cover.

`/lodestone`, guild-only, default permission Manage Server. Replies are ephemeral (CLAUDE.md: replies about settings), except `latest`, which posts the post's embed.

| Command | Behaviour |
|---|---|
| `/lodestone subscribe category channel [mention]` | Sends new posts in that category (or `all`) to the channel. Warns, and still saves, if the bot lacks View Channel, Send Messages or Embed Links there, like `/reminder create` does. |
| `/lodestone unsubscribe category` | Stops them. |
| `/lodestone events mode [data_center]` | Turns automatic maintenance events on and chooses how many kinds qualify (see filter below). Warns if the bot lacks Create Events. |
| `/lodestone announcements mode` | Sets how other dated announcements become events: `off`, `manual` (a mod confirms) or `auto` (the bot parses the dates). |
| `/lodestone region locale` | Chooses which Lodestone to follow. |
| `/lodestone list` | Shows the server's subscriptions and settings, plus how many auto-created events were later corrected or deleted. |
| `/lodestone latest [category]` | Shows the most recent post now. Useful for checking the setup. |

### Posting

- Pure embed builder in `newsEmbed.ts`: title linked to the post, description, image, a colour and label per category, the post's timestamp.
- For maintenance, show the window with Discord timestamp markup (`<t:...:F>`), so every member sees it in their own time zone.
- An optional role mention is the only mention allowed; set `allowedMentions` to exactly that role. Since #23 established that a mention inside an embed doesn't ping, put the role mention in the message content above the embed, as `src/reminders/reminderMessage.ts` does.

### Automatic maintenance events

Discord facts, verified 2026-11-20 against [Discord: Guild Scheduled Event](https://docs.discord.com/developers/resources/guild-scheduled-event):

- An external event (`entity_type` EXTERNAL, no channel) requires `scheduled_end_time` and `entity_metadata.location`. It becomes active at its start time by itself.
- Name 1 to 100 characters, description 1 to 1000, location 1 to 100. An optional cover image.
- At most **100 events with SCHEDULED or ACTIVE status** per server.
- Creating one needs **Create Events**. Editing or deleting one the bot created needs Create Events *or* Manage Events, so Create Events alone is enough for everything here. No gateway intent is needed.
- **Unverified:** the docs don't say the start must be in the future. Keep the rule below (start a minute ahead), and test what Discord does with a past start on the dev server in C3.

Rules:

| Situation | Action |
|---|---|
| New maintenance post, window in the future | Create an event. Name from the post title, location set to the post's URL (it fits in 100 characters), description with the window. Record it in `news_events`. |
| Maintenance already under way (unscheduled or emergency) | Create the event with the start set a minute ahead and the real end time. |
| Window already over | No event. |
| A known post's times change | Edit the existing event. |
| A **follow-up post** about the same maintenance (a new post, new ID) | Match it to the existing event by title stem and overlapping window (see Data source), and edit that event instead of creating a second one. |
| A human deleted the event | The edit fails with "unknown event". Mark it `dismissed` and never recreate it. |
| No end time available | Post the news but create no event. |
| The server has 100 scheduled or active events | Post the news, skip the event, and log it. |

**Filter.** One event per small maintenance would bury the calendar. `events_mode` controls this:

- `all_worlds`: only All Worlds and emergency maintenance, plus the server's own `data_center` if set. Recommended default once enabled.
- `game`: any maintenance that affects the game servers.
- `everything`: every maintenance post.

Classify by title keywords in a pure, fixture-tested function, using the titles above as the first fixtures. Every maintenance post is still sent to the channel regardless of the filter; the filter only governs events.

### Events for other announcements

PvP season and series starts, housing demolition dates and similar posts carry their dates in free text, in formats that vary from post to post. Automatic parsing will sometimes be wrong, so it is a per-server choice that can be switched at any time with `/lodestone announcements mode`.

A list of title patterns marks a post as a likely dated announcement (`PvP Series`, `Season`, `Housing Demolition`, and so on; extendable). What happens next depends on the mode:

| Mode | Behaviour |
|---|---|
| `off` | The post is sent to the channel as normal news. Nothing else. |
| `manual` (default) | The news embed carries a **Create event** button, usable by members with Manage Server (or Manage Events). It opens a form pre-filled with the title, asking for start and end. On submit the bot creates the event. |
| `auto` | The bot reads the post body and tries to extract the dates. If it is confident, it creates the event itself. If not, it falls back to the `manual` button for that post. |

**Rules for `auto`**, so a bad parse is rare and easy to undo:

- Create an event only when the text yields an explicit date, time and time zone, the start is in the future and within a sane horizon (for example 120 days), and any end is after the start. Anything less falls back to the button.
- Many of these posts give only a start ("Series 9 begins on ..."). Discord requires an end, so use a fixed default length (for example one hour) and say so in the event description.
- Mark the event as automatic in its description, with the link to the post, so members know to check the source.
- The news embed for an auto-created event carries **Fix times** and **Remove event** buttons for mods. Fix times opens the same form as manual mode.
- Record `origin = 'auto'` in `news_events`, set `corrected` when a mod fixes the times, and `dismissed` when the event is removed. `/lodestone list` reports those counts, which is the evidence for deciding whether to stay on `auto` or switch back to `manual`.

The parser is a pure function over post text, tested with fixtures of real posts gathered in C0.

Both modes need buttons and forms that keep working after a bot restart, so `src/core/events/interactionCreate.ts` must route `isButton()` and `isModalSubmit()` by a custom-ID prefix. Put that routing after the autocomplete branch and outside the cooldown (which applies to slash commands only), with the same logged, self-catching error handling. Buttons check the clicker's permissions in code, because a button has no `setDefaultMemberPermissions`.

### Steps

**Replaced (2026-12-11):** build in the order of [`ffxiv-page.md`](ffxiv-page.md)'s Suggested pull request order, which drops the `/lodestone` command and adds the FFXIV page's Lodestone section (C2b); the steps below stay as the scope of each C-step.

- **C0. Verify the remaining unknowns**: the other categories and locales, where a post body comes from, and the Atom fallback. Save real responses as fixtures (the 2026-11-20 maintenance list above is a good start), and correct this section.
- **C1. Source client and normalisation**, tested with a stubbed `fetch` and the fixtures.
- **C2. Storage, poller (with shutdown), embed builder, and `/lodestone subscribe | unsubscribe | region | list | latest`**, plus the decision record. After this step the bot replaces the existing webhook. The README notes that the VM now makes outbound requests to the news source (the firewall note in `ORACLE_CLOUD_DEPLOYMENT.md` stays true: still outbound only).
- **C3. Automatic maintenance events**: the classifier, the create/update/skip rules, `/lodestone events`, the permission warning, and Create Events in the README's invite permissions.
- **C4. Manual mode** for other announcements: button and form routing, title patterns, `/lodestone announcements`.
- **C5. Auto mode**: the date parser with fixtures, the confidence rules, the Fix times and Remove event buttons, and the counts in `/lodestone list`.

Each step updates the README (Features, Commands, Project Structure) in its own PR.

### C-later

- Event cover image taken from the post's header image.
- Use the parser's best guess to pre-fill the form in manual mode.
- News sources for other games behind the same interface.

---

## Track D: Web dashboard

Not planned in detail yet. **D0 and D1 come earlier** (the owner's call, 2026-11-22): right after A8a to A8c and ahead of Track B, because two-way chat (A8, decision 0006) needs the dashboard's endpoint and login, and the owner put the Minecraft work first. D2 onwards still wait, for the reasons below. This section records why it waits, what to do now so it is cheap later, and the decisions it will need.

### Why D2 onwards come after the other tracks

- **It is the largest single piece of work**, and the first thing in this project that accepts connections from the internet. Today the VM has no inbound ports open at all. A dashboard needs a web server, Discord login, sessions, HTTPS, a stable hostname, and either firewall changes in both the OCI security list and the VM's iptables, or a tunnel.
- **It is a second way to do things the slash commands must do anyway.** Built first, it would be designed against features that do not exist yet and reworked as each one lands.
- **It makes one Track A extra cheap.** Once the bot has an HTTPS endpoint, the Minecraft helper can report to the bot directly (two-way chat's endpoint, [A8](#discord-to-minecraft-chat-a8)), which is what a Minecraft status page would need.

### What to do during the feature tracks so the dashboard is cheap later

One rule, in the conventions below: **command files stay thin.** Validation, permission checks and database changes live in plain functions that take plain arguments (`guildId`, `userId`, values), not a Discord interaction. A web route can then call the same function a slash command calls. The existing reminder commands mix these and can be refactored when the dashboard reaches them.

### Likely shape

| Question | Leaning | Why |
|---|---|---|
| Where it runs | Inside the bot process | It shares the one database connection and the live Discord client, which it needs for channel lists, refreshing the reminder status embed and creating events. |
| Login | Discord OAuth2 (`identify` only; which servers a user may manage, the bot asks Discord itself: [decision 0012](../decisions/0012-dashboard-checks-server-access-itself.md)) | No passwords to store. Needs the application's client secret in the VM's `.env`; sessions are in `bot.db`. |
| Who can change what | A server's admins and moderators, from [D2a](#d2a-server-settings) ([decision 0025](../decisions/0025-server-settings-admin-and-moderator-roles.md)); before it, Manage Server (decision 0012) and the bridges' owner and allowed role (decision 0013) | Members edit only their own collection entries. Enforced on the server for every write. |
| HTTPS and hostname | `https://shrimp-fried-rice.alexle.dev`, on the owner's domain (bought at Porkbun, DNS on Cloudflare's free plan), through a Cloudflare Tunnel: no inbound port on the VM ([decision 0008](../decisions/0008-dashboard-hostname-and-https.md)) | The domain is the one exception to free tiers only (CLAUDE.md). Checked 2026-11-23: Cloudflare's quick tunnels are for testing only ([Cloudflare: Quick Tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/), first checked 2026-11-20), deSEC's `dedyn.io` has suspended registration, and Tailscale Funnel is in beta with unpublished bandwidth limits. The record compares them all, with Caddy on the same name as the fallback. The Discord OAuth2 redirect URL needs the stable hostname. |
| Pages | D1's pages rendered on the server, with no scripts; from B6, new pages are a React app at `/app`, built in GitHub Actions and served by Cloudflare, with live updates ([decisions 0019](../decisions/0019-dashboard-pages-in-react-at-app.md) and [0020](../decisions/0020-live-updates-over-server-sent-events.md)) | The bot's run and deploy stay without a build; the site loads while the bot is down. |
| Libraries | Hono (`hono` and `@hono/node-server`, neither with dependencies of its own), pages through its `html` helper, as no JSX runs without a build ([decision 0009](../decisions/0009-dashboard-on-hono.md)); today's pages, as new ones are React (decision 0019) | A runtime dependency is the owner's decision (CLAUDE.md); the owner chose Hono on 2026-11-23. The record compares `node:http` with no framework, Fastify, Express and a separate Next.js app. |

### Suggested order when it starts

- **D0. Decisions**, each a decision record: the hostname and HTTPS route (free tiers, plus the owner's domain), proxy or tunnel, web framework or none. Decided 2026-11-23 as two records, since a tunnel brings its own hostname and certificate: [0008](../decisions/0008-dashboard-hostname-and-https.md) (`shrimp-fried-rice.alexle.dev` through a Cloudflare Tunnel) and [0009](../decisions/0009-dashboard-on-hono.md) (Hono in the bot, long-polling for the helper).
- **D1. Read-only site**: login, server picker, and pages that only display. With D1 now ahead of Track B, the first page is a server's reminders (they exist today), and the Minecraft bridge's pages follow in A8f. The collection grid (members by items) joins when Track B lands; it restores the spreadsheet view the group is used to.
- **D2. Editing**: reminders, Lodestone subscriptions and modes, collection catalog and entries. It starts with [D2a](#d2a-server-settings), a server settings page every feature reads, then the collections' moderator actions as [B8](#b8-moderators-actions-on-the-dashboard) (the owner's calls, 2026-12-07).
- **D3. Minecraft**: two-way chat and linking ([A8](#discord-to-minecraft-chat-a8), A8d to A8i): the helper's endpoint, pairing, bridge settings, My Minecraft accounts. The bridge then reports to the bot, which gives the status and recent events page.

- **The remaining Hono pages, and the bare address, move to `/app`** (the owner's ask, 2026-12-15), planned in [`dashboard-pages-to-app.md`](dashboard-pages-to-app.md), before editing reminders.

Security work (CSRF protection, session expiry, rate limiting) belongs in D1, not after.

### D2a. Server settings

Asked for by the owner on 2026-12-07, before [B8](#b8-moderators-actions-on-the-dashboard) (moderators' actions on the collections page, with [decision 0024](../decisions/0024-dashboard-moderator-edits-saved-and-noticed-once.md)): one settings page per server that every feature reads, as other bots' dashboards have ([decision 0025](../decisions/0025-server-settings-admin-and-moderator-roles.md), accepted 2026-12-07). The owner's calls that day: Manage Server **not** an admin unless the owner or an Administrator turns the switch on; the allowed role copied as an **admin** role; two tiers, **admins** and **moderators**; the admin commands keep Discord's Manage Server default, and the page **shows which roles can't use them yet**, linking to Integrations; the owner and Administrators change the admin roles; the bridges' allowed role is **folded into the admin roles**.

Who is who:

| Tier | Members | Changes |
|---|---|---|
| Owner | The server's owner | Everything below, and 0021's usernames setting |
| Admin | The owner; Administrator; Manage Server, while "Manage Server counts as admin" is on (off by default, the owner's call); an admin role. Those by permission or role not in timeout | The server's settings and every feature's: reminders, Minecraft bridges, the collections' catalog; the moderator roles and the notices channel. The owner and Administrators alone change the admin roles and the switch |
| Moderator | Admins, and a moderator role, not in timeout | A feature's actions on other members, named by each feature (first B8's) |
| Member | Anyone in the server | Their own: Minecraft accounts (decision 0014), collection ticks |

The page, at `/app/servers/:guildId/settings`, in sections as other bots' general settings are:

- **Permissions**: admin roles and moderator roles, each a list of the server's roles to add and remove (not `@everyone`, nor a role held by an integration; a role in one list at most, and moving one into or out of the admin roles is the owner's and Administrators' alone); the switch "Members with Manage Server are admins"; who may change each, said beside it. Each Save checks the changer afresh (decision 0012).
- **Notices channel** (added with B8, which first uses it): a choice of the text and announcement channels the admin changing it can view and send in (as pairing offers a bridge's channels), naming one the bot can't view or send in.
- **Command access**: for each admin command, the roles of its tier that can't use it in Discord (`/reminder`: admin roles; `/recruit` and `/collectionadmin`: admin and moderator roles), with the step in Server Settings → Integrations; read with the bot's own token if Discord allows it (a probe first), else the step alone.
- A **sidebar** for the server: Settings, Collections, Minecraft, Reminders, each shown to those who may open it. The Hono pages (reminders, Minecraft) are linked as they are until they move to React.

On the bot:

- A `src/settings/` area: `storage.ts` with `server_settings` (`guild_id`, `manage_server_is_admin` default 0, `notices_channel_id`) and `server_roles` (`guild_id`, `role_id`, `tier` of `admin` or `moderator`; primary key `guild_id, role_id`, so one tier a role), the migration copying each `minecraft_guild_settings.allowed_role_id` into an admin role and dropping that table, which holds nothing else (the owner's OK, as it isn't additive; else a reset, pre-release), with `getMinecraftGuildSettings` and `setAllowedRole` going and the table leaving `__resetForTests`, its `roleDelete` and `guildDelete` events, and the live update for the page (decision 0020).
- `ServerRights` gains `admin`, `moderator` and `changeAdmins` (owner or Administrator) from the guard's one fetch; `manageBridges` goes, and Manage Server stays an input (to `admin` through the switch, and to 0021's usernames right) rather than a right of its own. `canManageBridges` in `minecraft/pairing.ts` becomes the admin check, so its `PairingMember` gains the member's permissions and `minecraft/` reads the settings' storage. `ROUTE_ACCESS`'s `server` and `bridges` become `admin`, `moderator` is added for B8, and the route-access test tries each level with every other.
- `GET`/`POST /api/servers/:guildId/settings` (`admin`; the admin roles and switch refused to an admin who isn't the owner or an Administrator), and `GET /api/servers/:guildId/settings/command-access` (`admin`).
- `/collectionadmin` checks the tier per subcommand: its catalog for admins, `entry` and `member` for moderators, so a moderator role granted the command in Integrations can't change the catalog. A member refused is told to ask for a moderator or admin role on the dashboard's settings page, as a server that granted the command to a mod role in Integrations (the advice above) finds its members refused until it does.

The series, each tried on the live dashboard before the next:

- **D2a-1. Decision 0025 and this plan.** Docs only.
- **D2a-2. The roles, on the bot** (done 2026-12-07, without the routes, which went to D2a-3): the area, the migration, `ServerRights`' tiers, the new access levels, the bridges following admins; the Minecraft role page stays, writing the server's admin roles until D2a-3 replaces it, so the roles can be changed between the two deploys. Restarts the bot. CLAUDE.md's architecture rules (the access levels, `requires('bridges')`, the areas with `settings/`), the `ROUTE_ACCESS` comment, the README's dashboard section, and decision 0012's and 0013's statuses (if 0025 is accepted by then).
- **D2a-3. The settings page and sidebar**, in two PRs (2026-12-07, to keep each reviewable):
  - **D2a-3a. The routes**, on the bot: `GET`/`POST /api/servers/:guildId/settings` (moved here from D2a-2) and the moderator roles' storage, the roles and switch saved whole; an admin by role changes the moderators only. Restarts the bot. Done (2026-12-07). The notices channel's setting went to [B8](#b8-moderators-actions-on-the-dashboard), its first user: a setting nothing reads would have needed its channel checks (the admin's own View Channel and Send Messages, the bot's) with nothing to try them against.
  - **D2a-3b. The page**, without command access, and the Minecraft role page removed (with `setAdminRoles`, which only it used, and the `change-admins` route level, which only it had). Publishes the site and restarts the bot. Done (2026-12-07): each role is one choice of no access, moderator or admin, so it can't be in both tiers.
  - **D2a-3c. The sidebar**, split off from D2a-3b (2026-12-07): a route telling `/app` which of the server's pages the viewer may open, and the sidebar on `/app`'s pages. Publishes the site and restarts the bot. Done (2026-12-07): `GET /api/servers/:guildId`, any member's, from the guard's answer; the bot's Hono pages keep their own links until they move to React.
- **D2a-4a. `/collectionadmin`'s tiers per subcommand**, split off from D2a-4 (2026-12-07): done; the refusal names the settings page.
- **D2a-4b. Command access**, after a probe on the dev bot (with the owner's OK) of reading a server's command permissions with the bot's token. Restarts the bot and publishes the site. Done (2026-12-07): judged by Discord's flowchart for command permissions (its docs repo's `images/new-permissions-flowchart.svg`, which the docs page no longer shows), where an allow for the bot as a whole still needs the command's default permission, unlike the command's own allow.
- Then **B8**, with moderators, adding this page's notices channel (its setting, route and the channel checks above) as its first user (decision 0024, changed with this one).

Probed on the dev bot (2026-12-07, decision 0025's Context): the bot's token reads a server's command permissions (200, an empty list with no overrides; 404 code 10066 for a command without one). Again with an override set in Integrations on a dev server (`/reminder`: a role allowed, `#requests` allowed): 200 with both entries, the channel by its own id. A third time with `@everyone` denied and "All Channels" set: `@everyone` as a role entry with the server's id (`false`), "All Channels" as a channel entry with the server's id minus one; those reads took 2.0 and 2.6 s, so command access loads after the rest of the page. A fourth time with a role allowed for the bot as a whole: one entry keyed by the application's id (200, about 0.1 s). A command's own overrides and the application-wide ones at once weren't tried then (the fifth probe below did); how they combine is from Discord's docs, which D2a-4's tests follow. A fifth time, after D2a-4b, in the Discord client: a role allowed for the bot as a whole only, without Manage Server or Administrator (nor `@everyone`), didn't get `/reminder` or `/recruit`; allowed on `/reminder` itself as well, the bot-wide allow still set, it got `/reminder`, as the flowchart says.

---

## Track E: Membership follow-ups

Two separate features that share one idea: store a due date in the database and let the existing poller in `src/core/scheduler.ts` act on it. Thirty days is far too long to hold in a timer, and the database row survives restarts and deploys.

Neither feature is FF14-specific in code. Roles, channels, wording and day counts are all configuration.

### How the due checks fit the scheduler

Each feature adds a `{ name, run(signal) }` check to the list `src/core/events/ready.ts` passes to `startScheduler`, beside `dueReminderChecks(client)`, and gets the overlap guard, logging and shutdown wait from `src/core/scheduler.ts` with no change there. A run stops its batch once its signal is aborted.

- Each feature's checks take a narrow interface of what they call on the client (for example a guild's `members.fetch` for the role check-in), as `SchedulerClient` is for the reminder checks, and the fakes in `test/mocks.ts` grow to match.
- These reminders are one-shot, not interval-based. A send Discord refuses for good (missing permissions, channel gone) must not be retried every poll (CLAUDE.md's scheduler rule). As built in E1: a channel that no longer exists, or a refused post, pauses the setting (its `enabled` column), logged, and the entries stay pending rather than being marked failed, since the cause holds for every entry in that server and a permission can be granted later. `/recruit list` and `/recruit config` show the pause, and `/recruit config channel:` resumes it. E2's `/rolecheck` should do the same. Network and 5xx errors are retried on the next poll, as for reminders.

### E-recruit: trial FC members, for moderators

[Decision record 0004](../decisions/0004-feature-storage-modules.md) (feature storage modules) came from [`refactor.md`](refactor.md)'s task 3, ahead of E1; E1 follows it.

**What a moderator does.** Records a new FC member by **in-game name** with a short note. Nothing ties the entry to a Discord account. After 30 days the bot posts in the moderators' channel, pinging the moderator role: this person joined 30 days ago, here is the note, are they still with us, promote them in game to full member.

One new migration appended to `MIGRATIONS`:

```sql
CREATE TABLE recruit_settings (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    ping_role_id TEXT,
    follow_up_days INTEGER NOT NULL DEFAULT 30,
    enabled INTEGER NOT NULL DEFAULT 1     -- 0: paused after a failed post (added in E1)
);

CREATE TABLE recruits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,                    -- in-game name as typed
    name_key TEXT NOT NULL,                -- lower-cased, trimmed
    note TEXT NOT NULL DEFAULT '',
    added_by TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    due_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',-- pending | reminded | promoted | left
    resolved_by TEXT,
    resolved_at INTEGER
);

-- A name may appear only once among open entries, but can be re-added after it is resolved.
CREATE UNIQUE INDEX recruits_open_name
    ON recruits (guild_id, name_key) WHERE status IN ('pending', 'reminded');
```

`/recruit`, guild-only, default permission Manage Server. The owner can grant the whole command to a moderator role in Server Settings → Integrations, which is Discord's own mechanism and needs no code.

| Command | Behaviour |
|---|---|
| `/recruit add name [note] [days]` | Records a trial member. The reminder is due in `days`, or the server default. (Built with the note optional.) |
| `/recruit edit name [note] [new_name] [days]` | Changes the note, the name or the due date (`days` after the entry was added, as `add` counts it). |
| `/recruit list [page]` | Shows open entries with who added them, the note and when each is due. (Built with pages, as 100 entries with notes don't fit in one reply.) |
| `/recruit resolve name outcome` | Closes an entry as `promoted` or `left`. |
| `/recruit snooze name days` | Pushes the reminder back, for "ask me again next week". |
| `/recruit remove name` | Deletes an entry made by mistake. |
| `/recruit config [channel] [role] [no_ping] [days]` | Sets where reminders go, which role is pinged and the default delay; options left out keep their value, and none shows the settings. Warns, and still saves, if the bot cannot post there or ping the role. |

- `name` on every command except `add` is an autocomplete over open entries, built like `/reminder`'s label autocomplete (#22). Like it, a typed name that matches nothing still gets a "not found" reply.
- Limits: name up to 50 characters, note up to 300. Cap open entries per server (100, as built), in the recruits' own storage module (`src/ffxiv/recruit/storage.ts`).
- The reminder is sent once and moves the entry to `reminded`. It stays in `/recruit list`, shown as overdue, until someone resolves or snoozes it.
- The reminder's only mention is the configured role, in the message content; set `allowedMentions` to exactly that. As built, a server's due reminders go out as one post per poll, pinging once, so a backlog doesn't ping once per entry; and `/recruit config` takes only a role the moderator could ping themselves, never `@everyone`.
- Replies to `/recruit` commands are ephemeral, since notes about people should not land in a public channel by accident.

### E-role: check-in after choosing a role

> **2026-12-10:** [`role-automations.md`](role-automations.md) plans this as a template of the automations feature the owner chose, replacing `/rolecheck` and the schema below. The intent and the pause-on-refusal reasoning below still hold; detection keeps its own record of who holds each watched role instead of a row per check-in.

**What the member sees.** Thirty days after they receive a tracked role (Free Company or Guest), the bot posts in the configured channel, mentioning them: it has been 30 days, are you still a guest or have you joined the FC, please update your role. The wording is configurable, with `{user}`, `{role}` and `{days}` placeholders. The default message includes `<id:customize>`, Discord's link to the server's Channels & Roles tab with its onboarding prompts (verified 2026-11-20, [Discord: Message Formatting, Guild Navigation Types](https://docs.discord.com/developers/reference)). The member mention goes in the message content, with `allowedMentions` set to exactly that user.

**The requirement this adds.** Noticing that a member gained a role needs the **Server Members Intent** (`GuildMembers`), a privileged intent the bot does not request today (`src/index.ts` asks for `Guilds` and `GuildExpressions`). `GUILD_MEMBER_UPDATE` and `GUILD_MEMBER_REMOVE` both need it (verified 2026-11-20, [Discord: Gateway Events](https://docs.discord.com/developers/events/gateway-events)).

- It is a switch on the Bot tab of the Developer Portal, needed on both the production and dev applications.
- **Order matters.** If the code requests the intent before the switch is on, Discord refuses the login. The deploy's login check would then fail the job, but the bot would be down, crash-looping under `Restart=on-failure`, until a fix or the switch. Turn the switch on first, then merge.
- The README's Local Setup ("no privileged gateway intents need to be enabled") and `ORACLE_CLOUD_DEPLOYMENT.md`'s application setup change in the same PR.

**Detecting the role.** Do not rely on comparing a member's old and new roles: discord.js only has the old state for members it happens to have cached. Instead make the handler idempotent and look only at the member's current roles:

- On a member update: for each tracked role the member holds with no row yet, insert a row due in `delay_days`. For each row whose role the member no longer holds, delete it.
- On a member leaving: delete their rows.
- Enable `Partials.GuildMember`. Checked in the installed discord.js 14.27.0 (`src/client/actions/GuildMemberUpdate.js`): without it, an update for a member that isn't cached emits `guildMemberAvailable`, not `guildMemberUpdate`. With it, `guildMemberUpdate` fires and the old member is a partial, which this handler ignores anyway.
- **Tried 2026-12-10** (R1 of [`role-automations.md`](role-automations.md), which has the details): completing onboarding arrives as a member update with the `COMPLETED_ONBOARDING` flag, carrying its options' roles. Still unverified: whether a role picked partway through arrives before completion. Either way the handler above works.

Consequences of that rule: switching from Guest to FC starts a fresh 30 days for the new role and cancels the old one; removing and re-adding a role restarts the clock.

New event files under `src/ffxiv/events/` are loaded by `src/index.ts` and wrapped by `src/core/eventListener.ts`, so a handler that throws is logged, not a crash.

**When the reminder is due.** Fetch the member. If they have left or no longer hold the role, delete the row and send nothing. Otherwise post and mark the row sent. It is a one-time reminder per role held.

**Members the bot did not see.** Roles chosen while the bot was offline are missed by the event. A reconcile pass on startup, also available as `/rolecheck scan`, fetches the member list and adds rows for anyone holding a tracked role without one. It only considers members who joined after the feature was switched on, so enabling it does not queue a reminder for every existing member.

One new migration appended to `MIGRATIONS`:

```sql
CREATE TABLE rolecheck_settings (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    delay_days INTEGER NOT NULL DEFAULT 30,
    message TEXT,                          -- NULL means the built-in default wording
    enabled INTEGER NOT NULL DEFAULT 1,
    enabled_at INTEGER NOT NULL
);

CREATE TABLE rolecheck_roles (
    guild_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    PRIMARY KEY (guild_id, role_id)
);

CREATE TABLE rolecheck_pending (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    due_at INTEGER NOT NULL,
    sent_at INTEGER,                       -- NULL until the reminder is posted
    PRIMARY KEY (guild_id, user_id, role_id)
);
```

`/rolecheck`, guild-only, default permission Manage Server, replies ephemeral:

| Command | Behaviour |
|---|---|
| `/rolecheck setup channel [days] [message]` | Chooses the channel, the delay (default 30) and optional custom wording. Warns, and still saves, if the bot cannot post there. |
| `/rolecheck roles add role` / `roles remove role` | Chooses which roles start a check-in. |
| `/rolecheck toggle enabled` | Pauses or resumes the feature. |
| `/rolecheck status` | Shows the settings, how many check-ins are pending and when the next is due, and whether the channel stopped working. |
| `/rolecheck scan` | Runs the reconcile pass now. |

The reminder channel must be one the reminded member can see, or the mention reaches nobody.

### Steps

- **E1. `/recruit`**: the first feature storage module (`src/ffxiv/recruit/storage.ts`, per decision record 0004), its migration in `src/core/database.ts`, the commands, the due check in the scheduler, the reminder post, and the README, including its retitle and `CASESTUDY.md`'s Overview (see B's steps). Needs no new intent. The smallest feature in the plan, so it goes first.
- **E2. Role check-in**: the intent and partial in `src/index.ts`, the member update and member remove event files in `src/ffxiv/events/`, storage and migration, `/rolecheck`, the due check, the reconcile pass, a decision record for the privileged intent, and the README and `ORACLE_CLOUD_DEPLOYMENT.md` setup changes. **Confirm the portal switch is on for both applications before the PR is merged.**
- **E3. Buttons on both reminders** (optional): Promoted, Left and Snooze on the recruit reminder; Still a guest and Joined the FC on the role check-in, which swap the member's role and so need the bot to have Manage Roles and sit above those roles. Uses the button routing built in C4.

### E-later

- An optional Discord member link on a recruit entry, for trial members who do have Discord.
- Repeat the role check-in every N days while someone is still a Guest.
- Re-ping moderators weekly about recruit entries nobody has resolved.

---

## Conventions specific to this plan

CLAUDE.md's rules apply throughout: schema changes as migrations, erasable syntax, `.ts` imports, tests mirroring `src/`, ephemeral replies about settings, Manage Server on commands that change settings, comments that say why, and the PR workflow. `scripts/check.sh` (lint, format, typecheck, tests with coverage, as CI runs) must pass on every PR, and coverage (about 98% today) shouldn't drop.

In addition:

- **Command files stay thin**: validation, permission checks and database changes go in functions that take plain arguments rather than a Discord interaction, so the future dashboard can call them (see Track D).
- Slash commands are registered globally, so every new command appears in every server the bot is in; each server's data is separate. Each new or changed command's PR says so in its Deploys line, since the deploy re-registers commands.
- A new gateway intent must be switched on in the Developer Portal, for both applications, before the code requesting it is merged.

## Suggested pull request order

Small PRs, each green on its own. These go ahead of the roadmap's earlier Next up items.

1. E1 (`/recruit`, after the refactor in [`refactor.md`](refactor.md)): done, as three stacked PRs (storage, follow-up check, command)
2. A1 + A2 (parser and classifier, with the Track A record). The owner moved Track A ahead of B on 2026-11-21.
3. A3 + A4 + A5 + A6 (tailer, sender, entrypoint, docs), split if too big to review
4. A4b (player avatars, 10 bundled images), then A8a to A8c (the helper's parts of two-way chat that don't need the dashboard; decisions 0006 and 0007)
5. D0 + D1 (the dashboard's foundation: hostname and HTTPS, Discord login, a read-only reminders page). The owner moved it, and the rest of A8, ahead of Track B on 2026-11-22.
6. A8d to A8i (two-way chat, linking and pictures, through the bot and the dashboard)
7. B2 (collection storage)
8. B3 (`/collection`) and B4 (`/collectionadmin`), each based on B2, side by side
9. B5 (export), then B6 (the dashboard's collections page, as B6a to B6f), with B7 (a moderator's change pings the member) before B6f
   then B8 (moderators' actions on the dashboard, the collections part of D2, ahead of the rest of Track D at the owner's call of 2026-12-07)
10. C0 + C1 + C2 (Lodestone news posting, with the Track C record)
11. C3 (automatic maintenance events)
12. C4 (manual events for other announcements)
13. C5 (auto mode)
14. E2 (role check-in), after the Server Members Intent is switched on
15. E3, and anything from the "later" lists
16. Track D's D2 onwards (editing in the dashboard)
