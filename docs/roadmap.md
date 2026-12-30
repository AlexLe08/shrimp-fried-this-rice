# Roadmap

Current status and next steps: what's done, what to do next, and
candidates for later. A session starting a task reads this first. A
feature's PR adds its own Done entry (and moves or removes its Next up or
Later item), not a follow-up.

## Done

- **First version** (2026-08-27 to 09-06, direct commits then #1). Started from the
  discord.js guide's command and event handlers. SQLite storage through
  `better-sqlite3`, with `storage.ts` as the only module that touches it;
  `/reminder` (create, edit, list, toggle, delete, master) and
  `/remindme`; the polling scheduler, guarded against overlapping
  checks; the self-updating `/reminder status` embed; a 3-second
  per-user cooldown on each command. A production incident, a command
  whose error reply also failed crashing the bot through an unhandled
  rejection, was fixed in #1 with a `try`/`catch` around the fallback
  reply. Commands are
  registered globally (`DISCORD_GUILD_ID` dropped), so the bot works in
  any server and `/remindme` in DMs. Deployed to an Oracle Cloud "Always
  Free" VM as the systemd service `discordbotshrimp`
  (`ORACLE_CLOUD_DEPLOYMENT.md`).
- **Tests and CI** (2026-09-08 to 09-12, #2, #3). Vitest against an
  in-memory SQLite, with small `vi.fn()` fakes for Discord, and a CI
  workflow (type-check and tests) that `main`'s ruleset requires. The
  tests caught one bug: `getDueGuildReminders` used an inner `JOIN` on
  `guild_settings`, so a server that never ran `/reminder master` (no
  row) never had its reminders sent. It's a `LEFT JOIN` treating no row
  as enabled. A regression test also reproduces #1's crash incident.
- **Per-server cap, graceful shutdown, deploy job** (2026-09-12 to 09-17,
  #4 to #6). At most 20 reminders per server. `SIGTERM`/`SIGINT` stop
  the scheduler, destroy the client and close the database, with a
  5-second force exit. The `deploy` job: after `test` passes on `main`
  and the owner approves, it SSHes into the VM, resets to `origin/main`,
  installs, restarts the service and re-registers commands.
- **Claude Code workflow** (2026-11-19, #8, decision 0001). `CLAUDE.md`,
  a worktree per task (`scripts/new-worktree.sh`), `scripts/check.sh`
  mirroring CI, the `reviewer` subagent, squash-merged small PRs, and
  decision records, after wol-character-panel.
- **Starter commands removed** (2026-11-19, #9). `/ping`, `/echo`,
  `/info`, `/server`, `/user` and `/reload` from the guide. `/echo` let
  any member make the bot post anything, mentions included, where they
  couldn't post themselves; `/reload` had no permission check.
- **Refused sends stop retrying every minute** (2026-11-19, #10). A
  reminder whose channel is gone is disabled and shows so in
  `/reminder status`. A send Discord refuses (missing permissions, DMs
  closed) is retried after the reminder's own interval. Network and 5xx
  errors are retried on the next poll, as before.
- **Shutdown waits for sends under way** (2026-11-19, #11). A deploy's
  restart no longer repeats a reminder that was mid-send. A check that
  throws is logged instead of crashing the process.
- **Housekeeping** (2026-11-19, #7, #12 to #15). MIT licence; the docs
  name the deploy job and the `discordbotshrimp` service; comments say
  why, not what; Dependabot's `undici` security bump. ESLint
  (typescript-eslint, type-aware promise rules) and Prettier, run by CI
  and `scripts/check.sh`, with TypeScript pinned to `~6.0` for
  typescript-eslint. Lint found two real problems, fixed in #15: a
  rejected event handler crashed the process (now logged, through
  `src/eventListener.ts`), and a failed `client.login` was unhandled (now
  logged, exit 1, so systemd restarts it).
- **Deploy hardening** (2026-11-19, #17 to #19). A failed command
  registration exits nonzero and fails the deploy; the VM installs with
  `npm ci`, exactly what CI tested; the deploy waits, until 60 s after
  the restart, for the bot's `Ready! Logged in as` line and fails if it
  doesn't appear. Registration failing doesn't skip that wait.
- **Snoozing and schema migrations** (2026-11-19, #20, decisions 0002 and
  0003). `/reminder snooze` and `unsnooze`, and `/remindme snooze:`:
  30 minutes to a week, with the choice of sending a missed reminder when
  the snooze ends or waiting a full interval. The first schema change:
  `storage.ts` applies migrations versioned by `PRAGMA user_version` on
  startup; migration 0 added `snoozed_until`, which production's database
  took on the deploy. Before the bot has users, a breaking schema change
  may reset the database instead (0003). `/reminder list` keeps under
  Discord's 2000 characters. The docs no longer say `better-sqlite3`
  compiles from source (13 ships a prebuilt `linux-arm64` binary).
- **Label autocomplete** (2026-11-19, #22). `/reminder edit`, `toggle`,
  `snooze`, `unsnooze` and `delete` offer the server's labels as you
  type, each choice naming its interval, channel, and whether it's
  disabled or snoozed. `interactionCreate.ts` routes autocomplete ahead
  of the cooldown check (one fires per keystroke) and logs a failed one.
  Typing a label by hand still works, so the "No reminder found" check
  stays.
- **Reminders as embeds** (2026-11-20, #23). Server and DM reminders send
  an embed: the label as the title (`Reminder` in DMs), the message, and
  an "Every N minutes" footer, in one fixed colour (per-reminder styles
  would need a schema change). Checked on the dev server: a mention inside
  an embed isn't a mention to Discord, and a link isn't previewed in a bot
  message that has its own embed. So `src/reminderMessage.ts` repeats a
  server reminder's user, role, `@everyone` and `@here` mentions above the
  embed (not ones in code, spoilers, or escaped; within 2000 characters),
  and sends a message with a link as plain text, as before, to keep its
  preview. `/reminder create` and `edit` warn when Embed Links is missing,
  and the scheduler sends plain text where it is: Discord refuses a bot's
  embed without it (50013, seen on the dev server), which would have kept
  that reminder from ever sending.
- **Embed or plain text, per reminder** (2026-11-20, #24). An `embed` option on
  `/reminder create`, `/reminder edit` and `/remindme`; off sends plain
  text, as before #23. Migration 1 adds `embed` (default 1) to
  `guild_reminders` and `user_settings`, so existing reminders stay
  embeds. `/reminder list` and the `/remindme` view show the choice.
- **Warnings for custom emoji the bot can't use** (2026-11-20, #25). The
  roadmap had blamed the input: checked on the dev server, the client
  sends `<:name:id>` whether an emoji is picked, autocompleted or typed on
  mobile. An emoji shows as `:name:` text when the bot can't use it: from
  a server it isn't in, or from another server without Use External
  Emojis in the channel (in a DM, being in the emoji's server is enough),
  embed or not. That can't be worked around, so `/reminder create`,
  `edit` (new message or channel) and `/remindme` name those emoji, and
  ones whose server lost the boost for them, and still save. The
  `GuildExpressions` intent keeps the bot's emoji list current, so an
  emoji added after startup isn't flagged.
- **Narrow client types for the scheduler and status embed** (2026-11-20, #28).
  `startScheduler` and `refreshGuildStatusMessage` take `SchedulerClient`
  and `StatusMessageClient`: what they call on the client, down to the
  channel, user and message, rather than all of `Client`. Narrowing only
  the parameter wouldn't have been enough, as the fakes' channels aren't
  discord.js channels either. The tests pass `createMockClient()` without
  `as unknown as Client`; a real `Client` still fits, checked by `tsc`
  at every call site. The fakes' `users.fetch` and `guilds.fetch` now
  reject for an unknown id, as discord.js does, instead of resolving
  `null`.
- **Refactor before the feature tracks** (2026-11-20 to 11-21, #31 to
  #38, [`plans/refactor.md`](plans/refactor.md)). No behaviour change,
  held to by a snapshot of every registered command (#31). `src/` split
  into `core/` and `reminders/` feature folders with one command loader
  (#32); the database in `core/database.ts`, each area's queries in its
  own `storage.ts`, decision 0004, and the file renamed `bot.db`, which
  reset production (#33); shared reply, time and message-length helpers
  in `core/discord.ts` (#34); `/reminder` as one handler per subcommand
  (#35); the scheduler running a list of named checks, so a feature adds
  one (#36); interaction routing, a typed `Event`, and `EmojiClient`
  (#37); shared guild, channel and reply fakes in the tests, and
  `npm run typecheck` (so CI) checking `test/` too, through
  `test/tsconfig.json` (#38). A dropped import in #38 had passed lint
  and `typecheck` and failed only when the tests ran, as Vitest strips
  types unchecked.
- **Trial FC member follow-ups (`/recruit`)** (2026-11-21, #39 to #41,
  three stacked PRs, Track E1 of
  [`plans/minecraft-ff14-features.md`](plans/minecraft-ff14-features.md)).
  Moderators record trial members by in-game name with a note; when the
  follow-up is due (30 days by default) the bot posts once in the
  configured channel, pinging only the configured role, and the entry stays
  on `/recruit list` until resolved, snoozed or removed. The first feature
  storage module (`src/ffxiv/recruit/storage.ts`, decision 0004) and
  migration 2. One change from the plan: a refused post or a missing
  channel pauses that server's follow-ups (kept pending, shown in
  `/recruit list` and `config`, resumed by `/recruit config channel:`)
  instead of marking each entry failed. From review: a server's due
  follow-ups go out as one post per poll with a single ping (a backlog of
  up to 100 would have pinged once each), and `/recruit config` takes only
  a role the moderator could ping themselves, never `@everyone`. Not yet tried on a live server,
  including whether Mention Everyone lets the bot ping a role that doesn't
  allow mentions.
- **Minecraft bridge, first version** (2026-11-21, #43 to #47, Track A
  of [`plans/minecraft-ff14-features.md`](plans/minecraft-ff14-features.md),
  decision 0005). `mcbridge`, a helper with no dependencies beyond Node 24,
  runs beside a vanilla server, tails `latest.log`, and posts start and
  stop, joins and leaves, chat under each player's name (its Markdown
  escaped, so it reads as typed: the owner's call), and real errors to
  Discord through webhooks; setup in
  [`MINECRAFT_BRIDGE.md`](MINECRAFT_BRIDGE.md). The noise rules came from
  the owner's real 26.3 logs: lag alerts only when it repeats, the same
  error is posted once and then counted, at most 5 alerts a minute. From
  review: the tailer follows a replaced log by inode (a new one can outgrow
  the old offset between polls) and scans only the last 1 MiB at startup;
  the sender posts with `wait=true` (otherwise Discord reports success for
  a message it didn't save), bounds its 429 retries, times requests out,
  and resends a post Discord refuses under a player's name as the server,
  naming the player on each line. The owner's end-to-end test (2026-11-21,
  macOS) passed against webhooks in a test channel, both with hand-written
  log lines and with a real vanilla server. It settled two Discord
  behaviours: Discord refuses `clyde` in a message's username, so the
  fallback to the server's name is needed, and it hides the backslashes
  that escape chat. Not yet tried on Windows, nor run from the Task
  Scheduler, launchd or systemd setups.
- **Minecraft bridge crash reports** (2026-11-21, Track A7). An optional
  `crashReportsDir`: `mcbridge` polls it every 5 s and posts each new
  report, once its size has stopped changing, as a "Crashed" alert with
  the report's description, exception and file name. It goes through the
  alert gate, so a server crashing on every restart posts once and then a
  count, but never for the per-minute cap (a crash follows a burst of the
  log's own errors, which could fill it). Reports there at startup aren't posted. Tested end to end by
  the owner with a real vanilla report (from the game client, made with
  F3+C; the same layout as the server's): the alert, a copy of the same
  report counted in the shutdown summary instead of posted again, and
  reports present at startup skipped, all as expected.
- **Minecraft player avatars** (2026-11-21, #51, Track A4b). An `avatars` key in
  the `mcbridge` config gives each player's chat lines a picture: by
  default one of 10 bundled pixel-art heads (`assets/mcbridge-avatars/`,
  placeholders the owner may redraw under the same names) picked by a hash
  of the name, so nothing about a player leaves Discord; `skin` for players
  who opt in, from mc-heads.net by the UUID logged at login (crafatar has
  blocked Discord; minotar 404s an unknown name); a picked picture, an
  `https` link, or none. An offline-mode UUID gets a generated picture,
  not the skin of whoever owns the name on Mojang's side. Tested end to end
  by the owner on Discord desktop and mobile: the default pictures, a skin
  by UUID, a picked picture, a link, none, logging in again while online,
  an offline-mode server, and a refused config all behaved as expected. A
  picture can show Discord's default avatar for a moment before it loads,
  never longer.
- **RCON client for two-way chat** (2026-11-22, Track A8a).
  `src/minecraft/bridge/rcon.ts`, on `node:net` only, for the helper to
  run `tellraw` once two-way chat is wired up (A8e); nothing uses it yet.
  It logs in, runs one command at a time with a 5 s timeout, reconnects
  after a drop (1 s, doubling to 60 s, starting over once a connection
  has lasted 30 s), and stays off after a wrong password, with one
  callback for the alert. A command cut off by a dropped connection is
  retried once; one that timed out isn't, as a lagging server still runs
  it and a retry would show it twice. Two timeouts in a row, or TCP
  keepalive, reopen a connection that died silently. Commands must be
  printable ASCII within the wiki's 1446 bytes; the password and replies
  are UTF-8. From review, recalled from vanilla's source but not
  checked: vanilla reads one packet per read and drops a read holding
  two (hence one command at a time), and uses UTF-8. Tested against a
  fake RCON server; not yet tried against a real Minecraft server (A8h
  checks both, and measures the real command limit).
- **`tellraw` builder and `server.properties` reader** (2026-11-22, Track
  A8b). `src/minecraft/bridge/toMinecraft.ts` turns a Discord sender,
  text and the bridge's prefix and colour into `tellraw @a` with a
  JSON-style component: one line, no `§` or control characters,
  non-ASCII as `\uXXXX`, cut with `…` (never inside an emoji) to fit
  RCON's limit, everything typed kept inside its string by
  `JSON.stringify`. `src/minecraft/bridge/serverProperties.ts` reads the
  file as the server does (UTF-8, else ISO-8859-1; Java properties
  syntax) and gives RCON's port and password, or why it's off, and
  `online-mode`. Nothing uses either yet (A8e). Whether 26.3 accepts the
  component and its escapes is for the end-to-end test (A8h).
- **The `!link` line** (2026-11-22, Track A8c). `classify.ts` reads a
  chat line starting `!link` as its own event, with the code only when
  the text is exactly `!link` and six digits (anchored like chat, so only
  that player can produce it). `bridge.ts` posts it as ordinary chat, as
  before, unless it is given a `link` option, which only pairing will
  pass (A8e): then no `!link` line reaches Discord, and a well-formed one
  is reported with the player's UUID from this run's login line (or none
  after a restart) and `online-mode`. Codes in the log read at startup
  are never reported. Nothing passes the option yet. Tested from a
  hand-written fixture; no real `!link` line has been logged yet (A8h).
- **Dashboard decisions** (2026-11-23, Track D0; accepted by the owner
  that day). Two records, as a tunnel brings its own hostname and
  certificate, so the three D0 choices are two:
  [0008](decisions/0008-dashboard-hostname-and-https.md) serves the
  dashboard at `shrimp-fried-rice.alexle.dev`, on the owner's own domain
  (bought at Porkbun, the one exception to free tiers only, DNS on
  Cloudflare's free plan), through a Cloudflare Tunnel with no inbound
  port on the VM (Caddy on the same name is the fallback; free names
  were weighed first, and deSEC's has suspended sign-ups), and
  [0009](decisions/0009-dashboard-on-hono.md) runs it in the bot on
  Hono (the owner's choice of dependency), the helper long-polling.
  Facts checked against each provider's docs that day; what couldn't be
  is marked in the records.
- **Snapshots of `bot.db` on the VM** (2026-11-23, first part of backing up
  `bot.db`). `src/core/backup.ts` writes complete copies with `VACUUM INTO`
  to `backups/` beside the database (created `0700`), through a `.tmp`
  file renamed once finished, as SQLite's docs warn a cut-off one can be
  corrupt. One before pending migrations (newest 5 kept; if it fails the
  bot exits unmigrated, so the deploy's login check reports it; one at
  the same version from the last 10 minutes is reused, so a migration
  failing in systemd's 5 s restart loop doesn't push the older ones out),
  none for a new database or `:memory:`, and a daily scheduled check
  (newest 7 kept) timed from the newest snapshot's name, retrying an hour
  after a failure. Checked: SQLite fsyncs the output when the source's
  `synchronous` is NORMAL or FULL
  ([`lang_vacuum.html`](https://www.sqlite.org/lang_vacuum.html), read
  2026-11-23; the bot's is NORMAL, from a probe on `better-sqlite3`'s
  SQLite 3.53.4), and a snapshot is in rollback-journal mode, which
  `database.ts` switches to WAL when one is restored as `bot.db`. The
  folder isn't fsynced after the rename, so a power loss right after one
  could lose that snapshot (not the earlier ones). From review, not
  changed here: `deploycommands` imports `database.ts` too, so on a
  deploy with a migration it races the restarted bot to migrate (as
  before this) and to snapshot. Not yet run on the VM.
- **`bot.db` readable only by the bot's user** (2026-11-23, second part
  of backing up `bot.db`). `core/database.ts` sets `bot.db` to `0600` on
  every start (creating a new one that way) and any `-wal` and `-shm`
  left over; snapshots are `0600` before they're renamed into place, and
  saving one sets earlier ones (the umask's mode, inside the `0700`
  folder) the same way, so the first daily one after the deploy fixes
  them. Done
  in code rather than with `UMask=0077` in the systemd unit, as planned:
  the unit lives only on the VM, outside the deploy, and a probe on
  `better-sqlite3`'s SQLite 3.53.4 showed SQLite gives `-wal` and `-shm`
  the database's own mode whatever the umask, so a umask alone would have
  left them `0644` beside a `0644` `bot.db`. A failed `chmod` is logged
  and the bot runs on. Not yet run on the VM.
- **Encrypted copies of `bot.db` off the VM** (2026-11-24, third part of
  backing up `bot.db`; [decision 0011](decisions/0011-off-vm-backups.md)).
  `src/core/offsiteBackup.ts`, a scheduled check after the daily one,
  encrypts the newest daily snapshot not yet sent to the owner's age
  public key with `age-encryption` 0.3.1 (a new runtime dependency,
  approved in the decision) and `PUT`s it to a bucket's write-only
  pre-authenticated URL, under a new name each attempt; what was sent is
  kept in `backups/offsite-upload.json`. A failure is logged without the
  URL and retried hourly; shutdown aborts an upload under way. Once the
  newest copy is over 48 hours old, the application's owner (or its
  team's owner, from `client.application.fetch()`, so no new `.env`
  value) gets a DM once a day. Off unless `BACKUP_UPLOAD_URL` and
  `BACKUP_AGE_RECIPIENT` are both set, and a malformed one is refused at
  startup with a log line. Checked: `age-encryption` does X25519 through
  WebCrypto (`crypto.subtle`), so tests await each run for real between
  fake-timer polls; a bucket PAR's URL ends in `/o/` and an upload is a
  `PUT` with the name appended (Oracle's docs, 2026-11-24; the success
  status isn't stated, so any 2xx counts). The console setup is
  `ORACLE_CLOUD_DEPLOYMENT.md`'s section 10, for the owner. Set up and
  deployed 2026-11-24 (#62): the first copy reached the bucket, and the
  owner downloaded it and decrypted it with the age key into a working
  database. The console paths in section 10 were corrected from that
  walk-through. The stale-upload DM is not yet tried in Discord.
- **Restore procedure for `bot.db`** (2026-11-24, last part of backing up
  `bot.db`, which the owner put first in Next up on 2026-11-23 after
  reviewing decisions 0001 to 0009 for serious consequences). `ORACLE_CLOUD_DEPLOYMENT.md` section 11: which copy to restore
  (a pre-migration snapshot, a daily one, or an off-VM copy after
  rebuilding the VM), getting an off-VM copy onto the VM, a check of a copy
  through the project's own `better-sqlite3` (the VM may have no `sqlite3`),
  and the steps: stop, set `bot.db` aside with its `-wal` and `-shm`, copy
  in, start. Tried locally on throwaway databases first, which shaped
  that step: after a crash `bot.db` alone held 4 KB and its `-wal` the
  rest, and a `-wal` left beside a restored file was replayed into it, so
  the restore came up with the old rows and `integrity_check` still said
  `ok`. A drill restores a `VACUUM INTO` copy made right after stopping
  the bot, so trying it loses nothing (checked locally: it includes what's
  still in the `-wal`). The owner ran the drill on the VM on 2026-11-24,
  after #64 merged, and it worked. Decision 0011 asks for it again after
  a large schema change or every few months.
- **The dashboard's web server** (2026-11-24, first part of D1;
  decisions 0008 and 0009). `hono` and `@hono/node-server` join
  `package.json`. `src/dashboard/server.ts` serves the app on `127.0.0.1`
  at `DASHBOARD_PORT` (off without it; a malformed or taken port is
  logged and the bot runs on), with only `/health` so far; shutdown stops
  it first, finishing requests under way and cutting off any still going
  after 2 s (before `index.ts`'s 5 s forced exit). Checked: `cloudflared` keeps an
  idle connection to the origin for 90 s by default (Cloudflare's origin
  parameters, 2026-11-24) and Node closes one after 5 s, which would fail
  `cloudflared`'s next request on it with a 502, so the server keeps them
  for 100 s; a probe on Node 24.21 showed a socket idle for 70 s, past
  `headersTimeout`'s 60, still answered. Node 24's `server.close()`
  closes idle connections itself, so shutdown doesn't wait on them.
  `overrideGlobalObjects: false` stops `@hono/node-server` replacing the
  process's global `Request` and `Response`. Installing `cloudflared` and
  the route are `ORACLE_CLOUD_DEPLOYMENT.md` section 12, which the owner
  followed on the VM on 2026-11-24: `/health` answered `ok` on the VM and
  through `https://shrimp-fried-rice.alexle.dev`.
- **Dashboard login sessions** (2026-11-24, second part of D1). Stored
  in `bot.db`, the owner's call that day over a signed cookie (decision
  0009 left it to D1): a session can be ended on the server, and a
  cookie that's no longer wanted stops working. Migration 3 adds
  `dashboard_sessions`. The cookie will hold 32 random bytes; the table
  keeps only their SHA-256, so a snapshot or off-VM copy can't sign
  anyone in. A session lasts 7 days from login, a user keeps at most 10,
  and expired ones are deleted when anyone logs in (until then they sign
  no one in). Discord login uses them (below).
- **Dashboard login with Discord** (2026-11-24, third part of D1).
  `/login`, `/auth/callback` and `POST /logout`, and a home page that
  says who is signed in. OAuth2 with `identify` only; the `state` is
  kept in a 10-minute `__Host-` cookie and compared in constant time, so
  a callback from a login another browser started is refused. Discord's
  token is used once, for `/users/@me`, then revoked. The session cookie
  is `__Host-session` (`HttpOnly`, `Secure`, `SameSite=Lax`), and a new
  login ends the browser's earlier session. Hono's CSRF check, given the
  exact public origin and `Sec-Fetch-Site: same-origin`, guards form
  posts; Hono's security headers on every response, with
  `Referrer-Policy: same-origin` (its default, `no-referrer`, makes
  browsers send `Origin: null` on the dashboard's own form posts, from
  review), a CSP allowing nothing but form posts to the dashboard, and
  `Cache-Control: no-store`. Logins are capped at 30 a minute for the
  whole dashboard, and stop until Discord's `Retry-After` after a 429:
  anyone can start one, and Discord blocks an IP after 10,000 refused
  requests in 10 minutes (its rate limit docs, 2026-11-24), which would
  cut the bot off too. Off without
  `DISCORD_CLIENT_SECRET` and `DASHBOARD_URL` (`ORACLE_CLOUD_DEPLOYMENT.md`
  section 13, for the owner). Checked against Discord's OAuth2 docs
  (2026-11-24): the token exchange is a form post with HTTP Basic client
  credentials, and Discord recommends `state`. Set up by the owner on
  2026-11-24 (section 13), and logging in through Discord and logging
  out both worked on the live dashboard. The first try showed Discord's "Invalid OAuth2
  redirect_uri" although the bot sent the right one: the redirect wasn't
  yet saved on the production application. Section 13 now says so.
  Whether a browser keeps a `Secure` cookie on `http://127.0.0.1` for
  local login isn't checked.
- **Dashboard server list, guarded per server** (2026-11-24, fourth
  part of D1). `/servers` lists the servers the bot is in where the
  user has Manage Server, and `/servers/<id>` shows one (its name, until
  the reminders page). The owner's call that day ([decision
  0012](decisions/0012-dashboard-checks-server-access-itself.md)): the bot checks for
  itself rather than asking for the `guilds` scope at login, so
  permissions are current on every page, not as they were at login.
  `dashboard/access.ts` asks Discord with `members.fetch({ force: true })`:
  without the privileged Server Members intent the bot isn't told of
  role changes, so a cached member could keep a lost permission. From
  review: each answer is reused for 30 s (a check under way is shared),
  as each is a call in the request queue reminders share and any
  signed-in visitor could otherwise reload a page into it; and a member
  in timeout is refused, which discord.js's permissions ignore. One guard on `/servers/:guildId/*` (which Hono matches for
  `/servers/:guildId` too; registering both ran it twice) answers the
  same 404 for a server the bot isn't in, a non-member and a member
  without Manage Server. `ROUTE_ACCESS` lists every route as public,
  signed-in or server, and a test fails for one served but not listed
  (decision 0009's deny-by-default check), then tries every non-public
  route signed out and every server route as another server's manager.
  Tried by the owner on the live dashboard on 2026-11-24 after the
  deploy: the list showed the servers where they have Manage Server, as
  expected.
- **Dashboard reminders page** (2026-11-24, fifth part of D1).
  `/servers/<id>` lists the server's reminders, read-only: the master
  toggle, then each one's label, channel, interval, embed or plain text,
  message and where it stands. Where it stands moved out of the status
  embed into `reminders/reminderState.ts`, which both use, so the page
  and `/reminder status` can't disagree (the embed's tests pass
  unchanged). Channel names come from the bot's cache (no Discord call);
  one it can't see shows by its ID. Times are worked out on the server,
  as the CSP allows no scripts, with the exact UTC time as a tooltip.
  No new route, so `ROUTE_ACCESS` and the guard are unchanged. Tried by
  the owner on the live dashboard on 2026-11-24 after the deploy: a
  reminder created in Discord showed on the server's page.
- **Dashboard rate limits** (2026-11-24, sixth and last part of D1).
  `dashboard/rateLimit.ts`, fixed windows counted in memory (a restart
  clears them; no new dependency, as Hono has none built in): 60
  requests a minute per visitor (`/health` aside), 5 logins in 10
  minutes per visitor, checked before the dashboard-wide 30 a minute so
  one visitor can't use that up, and 30 signed-in pages a minute per
  account across its sessions and addresses. Together with the
  dashboard-wide cap, the per-visitor login limit is what slows new
  accounts piling up access checks (decision 0012). Answers are 429
  with `Retry-After`. A visitor is keyed on `CF-Connecting-IP`, an IPv6
  address by its /64; no usable address shares one count, logged once
  so a header that doesn't arrive shows in the journal. Past 10,000
  keys in a window, new ones share one count, so memory stays bounded.
  Checked against Cloudflare's HTTP headers docs (2026-11-24): the
  header carries the visitor's address to the origin. Neither those docs
  nor the Tunnel docs say Cloudflare replaces a value the client sent,
  or that the header reaches a tunnel origin, so the owner checked both
  on the live dashboard on 2026-11-24 after the deploy: the journal had
  no line about a missing `CF-Connecting-IP`, 61 loads in a minute from
  one machine got a 429 while another network still loaded, and
  requests sending forged `CF-Connecting-IP` values were still limited
  by the real address.
- **Minecraft bridge storage** (2026-11-24, first part of A8d). One
  additive migration (version 5) and `src/minecraft/storage.ts`: bridges
  (channels, webhooks, the keys derived from the pairing secret, server
  name, prefix, colour, default picture, the announced channel and the
  last relayed message id), pictures set by a bridge's managers, links,
  and who may manage bridges. Worked out from the plan's rough tables:
  a bridge's id is 128 random bits rather than a row number, as it
  travels in the clear and keys the per-bridge rate limit, so a stranger
  can't guess one and use up its limit; two keys are kept, one per
  direction, so a sealed reply can't be sent back as a request; the
  allowed role is per server, not per bridge, as adding the first
  bridge already needs it; and no foreign keys (SQLite enforces them
  only with a per-connection pragma that's off), so storage deletes a
  bridge's rows together in one transaction. The last relayed id only
  moves forward, compared as a snowflake. Linking a name again keeps
  its picture only for the same member and account. `GuildDelete`
  (`src/minecraft/events/guildDelete.ts`) deletes a server's bridges,
  pictures, links and settings; checked in discord.js 14.27's source
  that a server lost to an outage emits `GuildUnavailable` instead, so
  an outage wipes nothing. Nothing else uses the tables yet. A server
  the bot is removed from while it's offline (a deploy's seconds) keeps
  its rows, as `GuildDelete` never comes; see Later.
- **Sealing the Minecraft helper's messages** (2026-11-24, second part of
  A8d). `src/minecraft/bridge/seal.ts`, for both the bot and `mcbridge`
  (only `node:crypto`, so the helper stays dependency-free): a new
  pairing secret, its two keys (HKDF-SHA256, one per direction),
  sealing and opening with AES-256-GCM, checking an envelope before
  anything is looked up, and a replay guard (a 5-minute window either
  side, each nonce once, and nothing sealed before the bot started, so
  a request captured before a deploy can't be replayed after it, though
  nonces live only in memory). Worked out here: the IV doubles as the nonce;
  the tag also covers the route and, for a response, the request it
  answers, so a captured reply can't answer a later request; the time
  is checked apart from opening, so the bot can answer a skewed clock
  sealed; and the decipher sets the tag length, as Node otherwise
  accepts a truncated tag (DEP0182, checked in Node 24's docs). The
  derived keys and a sealed body are pinned by tests, so a change that
  would lock out running helpers fails. Not wired up yet: nothing calls
  it until the routes.
- **The Minecraft helper's endpoint** (2026-11-24, third part of A8d).
  `POST /minecraft/connect` and `POST /minecraft/poll` on the dashboard's
  server (`src/minecraft/helperRoutes.ts`), with each helper's session,
  held poll and waiting messages in memory (`src/minecraft/helperHub.ts`).
  A request is checked cheapest first: 240 a minute per address, JSON of
  at most 16 KiB, a well-formed envelope, 120 a minute per bridge before
  the lookup, then the seal and the replay guard. Refusals before the seal
  opens are in the clear (400, 401 for an unknown bridge and a forged seal
  alike, 413, 415, 429); every answer after it is sealed, so nobody on the
  way can fake a "taken over". A poll is held up to 50 s; a new connection
  takes the bridge over (the old session gets 409); a session that lapsed
  (60 s after its last poll) or that a restart forgot gets 410 and
  connects again; messages wait up to 30 s, at most 200 a bridge. Worked
  out here: the helper's routes skip the pages' 60-a-minute limit, as a
  busy channel means about a poll per message; `@hono/node-server` 2.1
  aborts a request's signal when its helper hangs up (read in its source,
  then tested against the real server), so a held poll lets go without
  taking a message; and shutdown answers held polls at once, then keeps
  closing connections as they go idle, as `server.close()` closes only
  those idle when it's called (found by the new shutdown test, which
  otherwise waited out the grace period). Not used yet: no bridge can be
  paired until the next part, and nothing delivers messages until the
  relay (A8e). Not tried through the real tunnel.
- **Pairing a Minecraft bridge** (2026-11-24, fourth part of A8d).
  `src/minecraft/pairing.ts`: `pairBridge` makes a bridge's chat and
  alerts webhooks and a new secret, stores only the keys derived from it,
  and returns the `mcbridge.json` to download (`logPath` left blank);
  `regenerateBridge` replaces the secret and both webhooks and deletes the
  old ones. Who may: the server's owner or the allowed role, not in
  timeout (`canManageBridges`). Everything is checked before a webhook is
  made, so a refusal leaves nothing behind: the server name by the
  helper's own rule (now shared from `config.ts`), each channel a text or
  announcement channel (a forum takes webhooks only into a thread), the
  member able to see it and manage its webhooks (also on regenerate, as
  the config holds the webhook URLs), and the bot with View Channel,
  Manage Webhooks and, in the chat channel, Read Message History for the
  catch-up (decision 0010). If Discord refuses the second webhook, the
  first is deleted. Worked out here: the webhooks are named
  "Minecraft chat" and "Minecraft alerts" rather than after the server,
  as Discord holds a webhook's name to its nickname rules and the helper
  names each post itself; regenerating deletes the webhooks the row held
  when the new ones were saved (read and replaced with no `await`
  between), so two at once leave no live webhook unrecorded, and an old
  one Discord wouldn't delete is returned for the page to name, as it
  still posts. The helper's config now accepts the `bot` key (an https
  address, http only on loopback, and the 32-byte secret, never quoted in
  an error); nothing reads it until A8e. Checked against Discord's docs
  (2026-11-24): Manage Webhooks for creating and deleting, names of 1 to
  80 characters without `clyde` or `discord`, 15 webhooks a channel
  (30007) and 1000 a server (30058), and an audit-log reason, which names
  the member. From review: at most 10 bridges a server
  (`MAX_BRIDGES_PER_GUILD`, as each takes two of a channel's 15
  webhooks); webhooks made for a pairing that then fails, the database
  included, are deleted, with their token so it needs no permission;
  regenerating returns what it saved rather than reading it again, and
  refuses if the channels changed meanwhile. Not used yet: the
  dashboard's pages (A8f) call it; not tried against Discord.
- **Links of members who left** (2026-11-24, last part of A8d).
  `fetchLinkedMember` (`src/minecraft/linkedMember.ts`) asks Discord for a
  link's member, not the cache, as without the Server Members intent the
  bot isn't told when someone leaves. Only Unknown Member (10007) and
  Unknown User (10013, a deleted account; the owner's call, 2026-11-24,
  as the dashboard's access check reads it the same way) delete their
  links on that server's bridges; a network error, a 5xx, a rate limit or
  anything else keeps them and is logged, and the caller falls back to
  the bridge's pictures. Checked in Discord's docs (2026-11-24): 10007 is
  Unknown Member, 10013 Unknown User, and only listing
  members needs the Server Members intent, not fetching one (the
  dashboard's access check already does so on the live site). It takes a
  narrow `LinkedMember` (`displayAvatarURL`, the plan's `discord`
  picture) rather than a generic member type, as `members.fetch` is
  overloaded and TypeScript would infer its `Collection` overload; a real
  `Guild` fitting is pinned by a type test. Not used yet: A8e looks the
  member up when the helper reports a player joining; not tried against
  Discord.
- **Reading bridge chat channels** (2026-11-24, first part of A8e).
  The bot asks for the `GuildMessages` and privileged Message Content
  intents, and `src/minecraft/relay.ts`, from a `MessageCreate` event,
  queues a member's message in a bridge's chat channel on the running
  dashboard's `HelperHub` as their server nickname and plain text
  (mentions and custom emoji as names through discord.js's
  `cleanContent`, `[image]`, `[file]`, `[sticker]`, `(reply to Name)`),
  at most 5 a second per bridge, and records its id as the last relayed.
  Only once the relay was announced in that channel (decision 0006);
  webhooks, apps, Discord's own messages and slash command replies are
  skipped. Checked in discord.js 14.27's source: `cleanContent` names
  cached members, roles and channels and turns `<:name:id>` into
  `:name:`; a reply's author comes from the gateway's
  `referenced_message`, so a reply to a relayed game message names the
  player, as its webhook carries their name; and `message.system` counts
  slash command replies as members' messages, so the type is checked
  instead. From review: the client caches no message
  (`src/core/clientOptions.ts`), as discord.js would otherwise keep the
  last 200 of every channel in every server, against the relay's promise
  to keep nothing; and a message queued just before a restart is recorded
  as relayed but lost with the queue, so the catch-up skips it (a few
  milliseconds while a helper polls; accepted). README's Local Setup and `ORACLE_CLOUD_DEPLOYMENT.md` now ask
  for Message Content on both apps (gateway close code 4014 otherwise,
  checked in `discord-api-types`). Not used yet: nothing announces a
  bridge until the dashboard's pages (A8f), and no helper polls until
  its side; not tried against Discord.
- **Announcing the relay** (2026-11-24, second part of A8e).
  `src/minecraft/announcement.ts` posts decision 0006's opt-in in a
  bridge's chat channel through its chat webhook, under the server's
  name with no pings, and records the channel, which the relay needs
  before it reads it. Posted when the helper is first active (any sealed
  request to the endpoint), not at pairing (the owner's call,
  2026-11-24), so it comes when chat starts to flow, and one place covers
  a chat moved to another channel and a refused post: tried again at most
  every 10 minutes, and not for a webhook Discord says is gone (10015)
  until it's regenerated. Two requests at once post once; nothing is
  recorded if the bridge changed while posting or once shutdown began
  (the dashboard closes the announcer before the database closes).
  Checked in discord.js 14.27's source: `WebhookClient` takes the
  webhook's id and token, and `send` takes `username` and
  `allowedMentions`; 10015 is Unknown Webhook in `discord-api-types`. Not
  used yet: nothing pairs a bridge until A8f, and no helper connects
  until its side; not tried against Discord.
- **Catching up after a restart** (2026-11-24, third part of A8e;
  decision 0010). Once ready, `src/minecraft/catchUp.ts` asks Discord's
  API for each relaying bridge's chat since the last relayed message (or
  5 minutes back, if later), keeps the oldest 20 members' messages, and
  queues them for the helper's next poll for up to 2 minutes. Live
  messages wait meanwhile and follow them; the first live one marks where
  the catch-up stops, and the live relay now skips anything at or before
  the last relayed id, so nothing goes twice. From review: the
  announcement now also records its own message id as the last relayed,
  so after a chat moves, a catch-up can't relay what was posted in the new
  channel before its announcement (decision 0006); held live messages are
  counted against the 5 a second as they arrive, not all at release, and
  wait at most 10 s; and each caught-up author's member is asked of
  Discord once, as API messages come without it and the cache is cold
  after a restart, so they show under their server nickname. Checked in Discord's docs
  (2026-11-24): `after`, `limit` 1 to 100, an answer listed newest first
  (which messages `after` picks isn't said, so it asks for 100 and sorts),
  and no messages, rather than an error, without Read Message History.
  Left to the helper's part: pacing caught-up messages into the game, and
  dropping them while the server is down (the bot doesn't know yet). Not
  used yet; not tried against Discord (A8h: a deploy with messages posted
  during it).
- **The helper's connection to the bot** (2026-11-25, fourth part of
  A8e). `src/minecraft/bridge/botClient.ts` connects and long-polls the
  bot's endpoint, sealed, and hands on the chat it gets: on a 410 it
  connects again, on a sealed 409 or a 401 it stops until restarted with
  one callback for the alert, it waits out a 429's `Retry-After`, backs off
  from 1 s doubling to 60 s on anything else (an unsealed 409 or a 403
  included, as anyone on the way or Cloudflare could send them), and
  corrects for its clock from the bot's sealed time. From review: a
  `bot.url` without its slash, a throwing callback (logged, not fatal), a
  connect without a session (backs off) and empty polls answered at once
  (1 s apart). Found here: pairing's
  config didn't name the bridge, which every sealed request carries; it's
  now `bot.bridge`, required (no config has been handed out yet). Tested
  against the bot's real routes and a scripted fake bot. Not started by
  `main.ts` yet, as connecting announces the relay before the helper can
  run `tellraw` (next: RCON); not tried through the real tunnel.
- **Into the game** (2026-11-25, fifth part of A8e).
  `src/minecraft/bridge/gameRelay.ts` reads `server.properties` at each
  server start, connects RCON, and sends chat from the bot as `tellraw
  @a`, one command at a time at most 5 a second in order, dropping chat
  while the server is down (waiting chat included) and chat that waited
  over 10 s (at most 50 wait). It stays off, with one
  alert per reason naming the fix and never quoting the password, when
  the file can't be read or parsed, RCON is disabled, the password is empty or
  refused, the port isn't one, or the password is weak: under 12
  characters, fewer than 5 different ones, or letters made only of common
  words (accepted by the owner, 2026-11-25). The config takes
  `serverPropertiesPath` and `rcon` (host, port), refused without `bot`.
  Not wired in yet (next); not tried against a real server (A8h).
- **Two-way chat in the helper** (2026-11-25, last helper part of A8e).
  With `bot` in its config, `mcbridge` starts the connection to the bot
  and the game relay: chat from Discord goes into the game. The log's
  start line and the startup scan (unless it says the server is stopped)
  read `server.properties` and connect RCON; the stop line disconnects,
  and while two-way chat is on the stop message adds "Messages sent here
  won't reach the game until it's back." RCON not connecting for 2
  minutes posts one alert naming where it tried (`rcon.ts`'s new
  `onUnreachable`), and a helper taken over or refused posts one alert
  saying what to do. Shutdown stops the connection and closes the relay
  after the last log entry is handled, and a closed relay never connects
  again (from review). `!link` lines stay chat until the bot takes link
  reports, which A8f does before issuing any code. Not tried
  against a real server or through the tunnel (A8h); nothing can be
  paired until A8f.
- **The bridge's settings, cached** (2026-11-25, last part of A8e). The
  bot answers each helper connect with the bridge's settings (server
  name, prefix, colour, default and per-player pictures), which the
  helper checks field by field and puts over its config's (the
  dashboard's win; a refused field keeps the config's), applying them at
  once to posts, the fallback sender and `tellraw`. It keeps the last
  ones in `mcbridge.settings.json` beside the config, tagged with the
  bridge's id, and reads them at startup, so posts keep their name and
  pictures while the bot is away. Not tried against a real server (A8h).
  With this, A8e is done.
- **Who reaches a server's Minecraft pages** (2026-11-25, first part of
  A8f; decision 0013). The dashboard's member fetch now answers two
  rights from one call (`dashboard/access.ts`): Manage Server (decision
  0012) and managing bridges (the server's owner or the allowed role, not
  in timeout, `canManageBridges`). The guard on `/servers/:guildId/*`
  lets in either, and each route requires its own (`requires('server')`,
  `requires('bridges')`), listed in `ROUTE_ACCESS`; a test tries every
  such route as a user holding only the other right. `/servers` lists
  servers where the user has either, linking the pages that are theirs,
  and `/servers/:guildId/minecraft` lists the paired bridges read-only
  (name, channels, and whether chat goes into the game yet). Worked out
  here: one guard with a check per route rather than a second guard on
  another prefix, which would split a server's pages and couldn't use
  `/minecraft/` (the helper's, outside the pages' rate limit). Not tried
  on the live dashboard; nothing pairs a bridge until the next part.
- **Adding a Minecraft server** (2026-11-25, second part of A8f).
  `/servers/:guildId/minecraft/new` pairs a bridge: a name, and the chat
  and alerts channels from those where the member can see and manage
  webhooks, then `pairBridge` as the member fetched fresh; the config
  for `mcbridge` is shown once, to copy. A refusal brings the form back
  with what to fix; a member who lost the right on the fresh check gets
  the guard's 404. The dashboard reaches pairing through
  `src/minecraft/dashboardPairing.ts` (`BridgePairing`), built from the
  bot's client in `index.ts`, rather than widening the dashboard's guild
  type to all of `PairingGuild`. Worked out here: the form asks Discord
  for the member rather than reusing the access check's cached answer,
  so the list names no channel they can't see (one call per form view,
  under the per-account page limit); the config is in a read-only box
  rather than a download, as the pages run no scripts and a download
  would need the secret again (a `data:` link with `download` is an
  option, not checked against browsers). The route tests now send a POST
  as the dashboard's own form does (`Origin` and a form body), as Hono's
  CSRF check otherwise answers 403 before the guard. From review: each
  form carries a one-time token (`dashboard/formTokens.ts`), used up
  before the POST pairs, so a reload or a double click can't pair twice
  (redirecting after it can't help, as the secret is in that response
  only); a refusal names a channel only from the member's own choices,
  as pairing refuses a voice channel, or one the member lacks rights in,
  before checking they can see it, which would have told an allowed-role
  member a hidden channel's name; and the form's body is capped at
  8 KiB. Not tried against Discord or on the live dashboard (A8h).
- **Who may manage Minecraft servers** (2026-11-25, third part of A8f).
  The owner alone (a third route level, `owner`, from the same member
  fetch) chooses the allowed role at `/servers/:guildId/minecraft/role`,
  or clears it; the Minecraft page names it. Offered: the server's roles
  but `@everyone` and integrations', highest first. Saving asks Discord
  afresh (`rightsIn` gains `{ fresh: true }`, skipping and replacing the
  30 s answer, decision 0012), so a former owner can't in the 30 s after
  the server changes hands, then redirects, as nothing in the answer is
  secret. Worked out here: no one-time token, as saving twice changes
  nothing; and the page warns that whoever can give the role can make
  themselves a manager. Not tried against Discord (A8h).
- **Regenerating and removing a Minecraft server** (2026-11-25, fourth
  part of A8f). Each bridge on the Minecraft page links
  `/servers/:guildId/minecraft/bridges/:bridgeId/regenerate` and
  `…/remove`, each a page that asks first (the pages run no scripts to
  confirm with). Regenerating (`regenerateBridge`, now offered) shows the
  new config once, behind a one-time token as pairing's is, and names
  any old webhook Discord kept, as it still posts. Removing
  (`removeBridge`, new) deletes the row with its links and pictures,
  then both webhooks by token, and goes back to the list. Both go
  through `BridgePairing` as the member fetched fresh, and end the
  helper's session at once (`HelperHub.end`): a poll held with the old
  keys would otherwise get chat for up to 50 s more, which matters for a
  leaked config. Worked out here: remove needs no token (nothing secret
  in its answer, and a second finds nothing) and doesn't check the
  member's rights in the channels, as it hands over no webhook URL and a
  manager must be able to remove a bridge whose channel they can no
  longer see. A bridge's own page, with its name, prefix, colour and
  default picture, comes next. Not tried against Discord (A8h).
- **A Minecraft server's settings** (2026-11-25, fifth part of A8f).
  `/servers/:guildId/minecraft/bridges/:bridgeId`, linked from each
  bridge on the Minecraft page, changes its name, prefix, colour and
  default picture (generated, skin, none, or the helper's config's).
  `checkSettingsChange` (`minecraft/bridgeSettings.ts`) checks each field
  by the helper's own rules (`serverNameProblem`, `isPrefix`,
  `isColour`), as the helper drops a field it would refuse, and a test
  passes what it saves through the helper's `readSettings`; a refusal
  names every field to fix. Saving asks Discord afresh, then queues the
  settings on the hub, so a connected helper applies them at once rather
  than at its next connect; this is the "settings message when the
  dashboard changes them" for these four fields. Worked out here: no
  one-time token (saving twice changes nothing) and a redirect after
  saving; hex colours are lowercased, as named ones must be. From
  review: the settings are held on the hub for as long as a session can
  live without polling (110 s), not chat's 30 s, so a helper backing off
  still gets them, and a full queue is logged. Not tried
  against Discord or a real helper (A8h).
- **Pictures for particular players** (2026-11-25, sixth part of A8f).
  A bridge's settings page lists the pictures set for players, each with
  a button to remove it, and sets one by Minecraft name (generated by
  name or by number, skin, none) through
  `POST …/bridges/:bridgeId/pictures`. `checkPictureChange`
  (`minecraft/bridgeSettings.ts`) uses the helper's own checks, now
  exported from `bridge/settings.ts` (`isPlayerName`,
  `isSettingsPicture`), and a test passes what it saves through the
  helper's `readSettings`. Saving asks Discord afresh and queues the
  settings on the hub, as the settings form does. From the last part's
  review: a bridge has pictures for at most 100 players
  (`MAX_PICTURES_PER_BRIDGE`, about 5 KB in every connect answer);
  past that `setPlayerPicture` refuses a new name but still changes one
  it has. Worked out here: its own form and route rather than rows in
  the settings form, so each refusal is about one player, and an empty
  picture removes one, as an empty default hands it to the config. Not
  tried against Discord or a real helper (A8h).
- **Members' links on a Minecraft server's page** (2026-11-25, seventh
  part of A8f). A bridge's settings page lists its links (player, the
  member, their user id, the day they linked), each with a button that
  removes it through `POST …/bridges/:bridgeId/links/remove`, asking
  Discord afresh. Worked out here: the member is named from the bot's
  member cache (filled by their messages and commands, checked in
  discord.js 14.27's `Message.js`; emptied on a restart), with the id
  always shown, rather than a fetch per link on every page view, which
  would wait on Discord's rate limit with links uncapped, or a name
  stored at linking, which goes stale; no token or page that asks
  first, as removing twice finds nothing and the player can link again;
  and nothing is sent to the helper, as nothing sends it linked
  players' pictures yet (once something does, removing must tell it).
  Nothing creates links yet, so the list stays empty until linking. Not
  tried against Discord or on the live dashboard (A8h).
- **`!link` reports** (2026-11-25, first part of linking, A8f). The bot
  takes a helper's report of a player's `!link` line at a third sealed
  route, `POST /minecraft/link`, and answers with the text the helper
  shows that player alone. `LinkCodes` (`minecraft/linking.ts`, memory
  only, as the plan has it) gives six-digit codes per bridge, name
  (without case) and member, each for 10 minutes and used once; every
  code for a name is voided after 5 wrong ones. `answerLinkReport`
  refuses an offline-mode server before looking at the code, asks a
  player whose login line the helper missed to log in again (keeping the
  code), refuses a UUID that isn't Mojang's, and saves the link with the
  log's spelling of the name. Worked out here: a member asking for a code
  replaces only their own for that name, not another member's, so asking
  can't void someone else's, and two members never hold the same code for
  one name, so a right code names who linked; the report needs no
  session, as the seal proves the bridge, and counts against its rate
  limit like any request; and the bot writes the player's answer rather
  than the helper, so its wording changes with a deploy instead of with
  every host's helper. From review: a UUID is kept in the log's form,
  lowercase with dashes, as a link is compared with the login's UUID as a
  string; and a wrong code counts for the name until its codes are voided,
  even if a member asks for a new one, so asking gives no more guesses.
  Whatever gives codes must limit how often a member asks, as `LinkCodes`
  caps nothing. Nothing gives codes yet and the helper doesn't
  report yet (next), so nothing changes for users.
- **The helper reporting `!link` lines** (2026-11-25, second part of
  linking, A8f). Once paired, `main.ts` gives `bridge.ts` its `link`
  option, so a `!link` line no longer reaches Discord: `linkReports.ts`
  sends a well-formed one through `botClient.ts`'s new `report` and shows
  that player alone the bot's answer through `gameRelay.ts`'s new `tell`
  (`privateCommand` in `toMinecraft.ts`, `tellraw <player>`, sharing
  chat's cleaning, escaping and cut). Worked out here: a report goes
  beside the poll loop, not through it, so it never waits on a held poll,
  with a 15 s timeout; it waits out a 429, as reports share the bridge's
  limit with polls (from the last part's review), corrects for its clock
  once, and backs off only while nothing takes the connection, its last
  try ending within a minute, as the player is waiting. From review:
  anything the bot may have acted on (a timeout, an error page, its own
  refusal) isn't sent again, as the bot's check isn't idempotent (a
  right code sent twice would be told "no code waiting", a wrong one
  would count twice towards voiding); a helper the bot stopped taking
  (taken over, or a 401) sends nothing, as a newer copy reports, and
  tells the player the server's mcbridge needs its owner; and a helper
  shutting down says nothing. Otherwise, without an answer the helper
  shows its own line ("couldn't check your code … try again in a few
  minutes"); those two are its only wording. A lost answer is logged
  under the player's name, not counted as chat. The answer goes
  in turn with chat but past chat's cap of 50, as there's one per line
  the bot took and the player is waiting; only a name Minecraft allows
  (`[A-Za-z0-9_]{1,16}`) is a target, so nothing can aim it at `@a`.
  Nothing gives codes yet, so a player typing `!link` is told there's no
  code waiting. Not tried against a real server (A8h).
- **My Minecraft accounts** (2026-11-25, third part of linking, A8f).
  `/servers/:guildId/minecraft/accounts`, for any member, lists their
  own links on that server's bridges with an Unlink button
  (`deleteOwnLink`, only theirs), and gives a code for a bridge and
  Minecraft name, shown once. A fourth access level, `member`, as
  decision 0013's Consequences foresaw, recorded in decision 0014
  (superseding 0013 in part): the guard on `/servers/:guildId/*`
  now lets in any member, each route requires its own right, and the
  deny-by-default test also tries every server, bridges and owner route
  as a member with no right. Worked out here: a code is answered with the
  page rather than a redirect, as it's shown once, and needs no token, as
  asking again only replaces the member's code for that name; one account
  gets at most 5 codes per 10 minutes across servers, as `LinkCodes` caps
  nothing (from the first part's review); both forms ask Discord afresh
  (decision 0012); and the server list shows a server where the user is
  only a member when it has a Minecraft server, linking this page alone.
  Members in timeout can link, as it's about themselves; managing still
  excludes them. A helper not yet updated posts a typed `!link` line to
  Discord as chat, which shows the code there, but only that player can
  use it, as the bot checks the code against the name typing it.
  The owner's calls (2026-11-25): server-rendered tabs over a single-page
  app (decision 0009's pages without scripts stand; a single-page app
  would still need 0014's checks on the server), heading the Minecraft
  page and this one, and the managers' tab hidden from a member who
  can't use it rather than greyed out. The tabs are plain links, as the
  pages' Content-Security-Policy allows no styles; styling them is its
  own change. Choosing a linked name's picture comes next. Not tried against Discord
  or a real server (A8h).
- **Choosing a linked name's picture** (2026-11-30, fourth part of
  linking, A8f). My Minecraft accounts gives each linked name a form
  choosing its picture in Discord (`discord`, `skin`, `generated`, or
  `default`, the Minecraft server's choice), saved on the member's own
  link through `POST …/accounts/picture` after asking Discord afresh.
  No migration: `minecraft_links.picture` and `setLinkPicture` came with
  A8d's storage. Each choice has a preview. The member's Discord picture
  comes from the access check's own fetch of them (`avatarUrl`), so no
  extra call. The generated picture their name hashes to is served by
  the dashboard (`/pictures/generated/<n>.png`, public and cacheable).
  The skin is shown by the link's UUID from mc-heads.net
  (`skinUrl`, now shared with the helper). The owner's call that day:
  skin previews load only after "Show skin previews", as they tell
  mc-heads.net the member's IP address and accounts. The page's CSP
  allows images from those places only (mc-heads.net only when asked),
  every other page none. Found by the tests: Hono's `secureHeaders`
  fixes its policy before the route runs, so the dashboard now sets the
  CSP itself after the route. Nothing sends linked players' pictures to
  the helper yet (next), so a choice has no effect in Discord until
  then. Not tried in a browser or against Discord (A8h).
- **Sending linked players' pictures to the helper** (2026-12-01, fifth
  part of linking, A8f). Once paired, the helper asks the bot for a
  player's picture when their login line shows a Mojang UUID, at a fourth
  sealed route, `POST /minecraft/joined`, and uses the answer for their
  chat before the bridge's pictures. The bot
  (`minecraft/linkedPictures.ts`) answers only for a link on that bridge
  made with the same UUID: `skin` and `generated` through the helper's
  own `avatarFor`, `discord` as the member's picture in that server
  (128 px PNG), asked of Discord each time through A8d's
  `fetchLinkedMember`, now used, which deletes the links of a member
  Discord says is gone; otherwise null, for the bridge's own. The helper
  (`bridge/linkedPictures.ts`) keeps answers in memory only (decision
  0007), each for the UUID it was asked with, forgotten when the server
  starts or stops. When a link changes (a member chooses a picture or
  unlinks, a manager removes it, a `!link` saves one) the bot queues
  `link-changed` with the name, and the helper asks again if that player
  is known this run, dropping any answer to an ask made before. Worked
  out here: asking at login, as the plan has it, rather than sending
  every linked picture with each connect, which would ask Discord for
  every linked member at once and go stale; the change message carries
  only the name, so every answer comes through the same check; logins in
  the startup scan aren't asked about (the backlog holds players long
  gone), so a player on since before the helper started is asked about
  at their first chat, which goes with the bridge's picture; one try per
  ask, as nobody waits on it, and after no answer a chat asks again only
  a minute on; and an answer lasts an hour, so a missed `link-changed`
  (the helper away longer than the bot holds it) or a changed Discord
  picture is picked up at the player's next chat after that. Left for
  later (from review): a lookup that finds a member gone deletes all
  their links on the server, but queues no `link-changed` for their
  other names, so one of those on at the time keeps its picture for up
  to that hour; telling the helper needs `deleteMemberLinks` to return
  the names. Not tried against Discord or a real server (A8h).
- **`/minecraft link` and `/minecraft avatar`** (2026-12-01, last part
  of linking, A8f). The slash-command fallbacks for when the dashboard
  can't be reached (the owner's call, 2026-11-22), any member, guild-only,
  ephemeral. `link name: [server:]` gives the same code My Minecraft
  accounts does; `avatar choice: [name:] [server:]` sets the member's own
  link's picture (`setLinkPicture`) and tells a connected helper
  (`queueLinkChanged`). `server:` autocompletes the Discord server's
  Minecraft servers by id (for `avatar`, only those where the member
  linked a name) and takes a name typed by hand; `name:` autocompletes
  the member's own linked names. Each is needed only when there's more
  than one. Worked out here: the dashboard's server now creates the
  `LinkCodes` and the per-account limit beside the hub, and
  `runningLinking()` hands them to the command (as `runningHelperHub()`
  does to the relay), so a command's code is one the helper's report is
  checked against, and the 5 codes per 10 minutes are shared with the
  dashboard rather than doubled; with the dashboard's server off, `link`
  says linking isn't available, as no helper could report the code, while
  `avatar` still saves. The in-game answers still say "in the dashboard";
  naming the commands there is left to the owner. Not tried against
  Discord (A8h); the deploy registers the new command. With this, A8f is
  done.
- **The setup guide for two-way chat** (2026-12-01, A8g).
  `docs/MINECRAFT_BRIDGE.md` gains a Two-way chat section: pairing in the
  dashboard (and moving a one-way bridge over), turning on RCON in
  `server.properties` with the helper's password rule and a `node`
  one-liner that makes a password it accepts, never forwarding the port,
  Docker (publishing RCON on `127.0.0.1`, the `rcon` override, images that
  write `server.properties` from environment variables), keeping
  `mcbridge.json` private (`chmod 600`; on Windows, inside the user
  folder) and regenerating it if it leaks, the announcement and the
  channel's topic, what reaches the game, the dashboard's settings and
  linking. Troubleshooting quotes each of the helper's two-way chat
  alerts (from review: the bad-port and malformed-file ones, a deleted chat webhook, and codes voided by a restart); the `bot` row of the config table now points there, and "Not
  yet" no longer lists Discord to Minecraft chat. The README's Features
  mention two-way chat. Nothing in the guide was followed on a real host
  yet: which variables the owner's Docker image uses for RCON is left to
  A8h.
- **A notice when a Minecraft server is regenerated or removed**
  (2026-12-01, found while scripting A8h). The helper's alert that the bot
  no longer accepts its secret goes through its alerts webhook, which
  regenerating or removing the bridge has just deleted, so it could only
  show in the helper's console. Now `regenerateBridge` and `removeBridge`
  post a notice through the old alerts webhook first, under the server's
  name, saying what happened and what to do (`postWithWebhook`, handed in
  by `index.ts`); a refused notice is logged without the token and never
  stops the deletes. The guide's Troubleshooting row says so. Tried in
  the owner's end-to-end test (next entry).
- **Two-way chat tested end to end** (2026-12-01, A8h). The owner's test
  against Discord, the live dashboard and their vanilla 26.3 server in
  Docker Desktop on macOS (`itzg/minecraft-server`), following a script
  (#103, deleted here) and the setup guide. Everything it checked
  passed. Found:
  - RCON on 26.3, with a probe sending raw packets: the command limit
    is exactly 1446 bytes (from 1447 the server answers nothing and
    closes the connection); two commands in one write are both lost and
    the connection closed, so one at a time is required; text is UTF-8;
    and `§` in a component's text is applied, so stripping it from
    Discord text is required. 26.3 logs neither `tellraw`'s output nor
    the RCON command, so nothing relayed can echo back. The comments in
    `rcon.ts` and `toMinecraft.ts` now cite these.
  - Into the game: the JSON-style component, the prefix's hex colour,
    accents and kanji intact (emoji draw as boxes, Minecraft's font),
    `§` stripped, mentions, emoji, attachments, stickers and replies by
    name, a 2000-character message cut with `…` to one line (about 1300
    characters shown), slash command replies and the stop message as
    designed. The announcement posted once; restarts don't repeat it.
    Minecraft to Discord kept working after the container restarted, so
    Docker Desktop's bind mount reports the new log.
  - Pairing, the one-time form, a second helper taken over (alert
    posted), settings applied at once and kept in
    `mcbridge.settings.json` while the bot is away (name and pictures,
    a player's `skin` by name), and reconnecting at once.
  - Linking: no code waiting, a dashboard and a `/minecraft link` code,
    wrong codes and voiding, a fresh code after it, unlinking and a
    manager's removal; each picture choice (and `/minecraft avatar`) in
    the desktop and phone apps and the page in a phone's browser. A
    player online since before the helper started was linked at once,
    as the startup scan keeps UUIDs from login lines (since #51), so "log out and back in" now answers only a player whose
    login isn't in the log; that answer wasn't seen. The real `!link`
    line is plain chat, `<Steve> !link 123456`, as the parser
    expects, and a line with `!link` mid-text reaches Discord.
  - Who may manage: no role gets 404 on every manager's page, the role
    gets in, and a save after losing it gets 404.
  - A webhook URL posted to directly (no `allowed_mentions`) **pings
    `@everyone`**, so a leaked config can; the guide's leak paragraph
    now says so. Regenerating posted the bot's notice (#103), the old
    webhook answered 404, the helper stopped with `unauthorized`, and
    the new config worked. Removing behaved as designed.
  - A bot deploy (a re-run of the deploy job): messages posted during
    it reached the game once each, in order.
  - The container had been made from Docker Desktop's Run form, which
    published only 25565: it was made again with
    `-p 127.0.0.1:25575:25575` and the same bind mount. The guide's
    Docker section now covers that, and `itzg/minecraft-server`'s RCON
    (on by default, a random password each start, docs checked
    2026-12-01).

  Once, with the bot away, a chat line went with Discord's default
  picture rather than the settings' `skin`; a retest gave the skin, and
  the settings file had been rewritten in between, so probably the
  "none" picture set earlier in the test, not yet replaced. Not tried:
  during the deploy, the helper's console lines, its own answer to a
  `!link` the bot can't take, and a code given before the deploy; more
  than 20 messages in a restart (which messages Discord's `after`
  picks); a member leaving; the weak-password and RCON-unreachable
  alerts; and the server's own reading of `enable-rcon=TRUE` and a
  non-integer `rcon.port` (the plan's A8b). With this, A8h is done.
- **A8h's two follow-ups** (2026-12-01). The bot's answers to `!link`
  that send a player to the dashboard (no code, a wrong or voided code,
  linked) carry the server's My Minecraft accounts address beside their
  text, and the helper ends the line with the dashboard's host,
  underlined in the bridge's colour, opening that page (`click_event`
  `open_url`, the field names minecraft.wiki gives since 1.21.5, checked
  2026-12-01). The text is unchanged, so a helper from before this shows
  it as it did and the two can be updated in either order; a page that
  isn't http or https, or is over 300 characters, is dropped and the
  text kept. No `hover_event`, to keep the command's bytes for the text.
  None on a dev bot without dashboard login. My Minecraft accounts'
  **Get a code** now redirects (303) to the page with a one-time id,
  held in memory with the member, server and code until the code would
  run out; the page shows the code once, so a refresh, another member's
  visit or an expired id shows a note that it was shown once and gives
  no new code. Not tried in game or on the live dashboard: whether 26.3
  opens a `tellraw` link, and how the client's link settings treat it.
- **`npm run mcbridge -- init`** (2026-12-02, A8i). `init.ts` looks in
  the folder it's typed in (or `--server`), then a `data` folder inside
  it for Docker (the owner's call), for `logs/latest.log` and
  `server.properties`. When RCON is off, or its password is one the
  helper refuses, it asks before setting `enable-rcon=true` and a new
  24-character base64url password, replacing only those keys' lines
  (every line setting one, continuations included) and adding a missing
  one at the end, in the file's line endings, with its other bytes
  unchanged whatever the encoding; a copy is kept as
  `server.properties.bak`, the file is written in place to keep its owner
  and mode, and the password is never printed. A bad `rcon.port` is
  reported, not changed. With `--config`, it writes `logPath` (asking
  before replacing another), then lists what `loadConfig` still refuses;
  without, it prints the line. Input that ends before an answer reads
  as no (piped input answers the first question only, as one readline
  takes all of it), and Ctrl+C at a question stops it (exit 130). A
  malformed `server.properties` is reported without the parser's
  message, which could quote part of the password. The closing line
  points a paired config to two-way chat's start step. The dashboard's
  paired page mentions it. Left as they are, from review: a
  `serverPropertiesPath` in the config isn't used (the dashboard's has
  none), and an existing `server.properties.bak` is overwritten. Tried
  through `npm --prefix` on a fake server folder; not against a real
  server: whether 26.3 keeps the edited file at its next start, and
  whether a running server ever writes `server.properties` back over it.
- **Deaths and advancements in the chat channel** (2026-12-02).
  `classify.ts` reads advancements (made, completed a challenge, reached
  a goal), players' deaths and the deaths of mobs with a custom name;
  `messages.ts` posts them under the server's name (🏆, 🏅, 🎯, 💀, 🪦),
  droppable like joins, with anvil-typed names escaped as chat is. A
  death is any `System chat: ` line starting with a player name that
  isn't a join, leave or advancement (the owner's call: no list of the
  ~80 death messages), so only on 26.3, which adds that prefix; a
  renamed player's join (`Alex (formerly known as Bob) joined the
  game`) is a join. A named mob's `Named entity … died: …` line posts
  its message; unnamed villagers aren't posted (the owner's call). The
  owner's real 26.3 log already held one death, so the tests that replay
  it now post it. The advancement, named-death and renamed-join formats
  are as recalled, not seen in a real log (a synthetic fixture): to try
  on the Docker test server. 26.3 does prefix replies to commands typed
  in the server's console with `System chat: ` (`There are 0 of a max of
  12 players online:`, seen on the owner's Docker test server on
  2026-12-03), so a death is posted only for a player who is online
  (the owner's call, 2026-12-03), tracked from joins and leaves and
  seeded from the helper's startup scan; the one killer-first message
  minecraft.wiki lists (`… showed Steve that not just the floor is
  lava`) is read for the player after `showed`.
- **`/say` and `/me` in the chat channel** (2026-12-02). `classify.ts`
  reads `[Steve] text` as `/say` and `* Steve text` as `/me`, with
  `[Not Secure] ` optional, never with `System chat: ` (where a relayed
  `[Discord] Alice: hi` would be, were a version to log `tellraw`). A
  sender must be a name or `@`, so bracketed command output never
  matches, and a `/say` whose text starts `<name> ` is skipped, so a
  team message (`[Team] <Steve> …`), if logged, can't pass for an
  announcement. The console's `Server`, RCON's `Rcon` and a command
  block's `@` post under the server's name, anyone else under theirs
  with their picture (a generated one when no login was seen, as the
  sender may be a named command block or a mob): `/say` with 📢, `/me`
  in italics, plain when it holds a link. A paired bridge posts no
  `/say` or `/me` starting with `!link`, nor reports it. Command blocks
  given a name with a space aren't read. As recalled from the game's
  wording (a synthetic fixture): to try on the Docker test server,
  along with whether `/teammsg` is logged at all.
- **A switch per kind of post** (2026-12-02, the owner's call). A
  bridge's settings page has a box per kind posted in its chat channel
  besides chat: start and stop, joins, leaves, deaths, named mobs'
  deaths, advancements, `/say` and `/me` (`POST_KINDS` in
  `minecraft/bridge/settings.ts`), all ticked at first. One additive
  migration (version 6): `minecraft_bridges.hidden_posts`, the kinds
  turned off, so a kind added later is posted until someone turns it
  off. The settings sent to the helper carry them (`hiddenPosts`); the
  helper skips those posts at once and keeps them in its settings cache,
  and with start and stop off it still connects RCON and stops relaying
  as before. A form loaded before the deploy has no boxes, so a hidden
  `posts` field marks the new one: without it, the saved choice stays.
  A helper too old to know the field posts everything, and unpaired
  helpers (no dashboard) post everything too. Not tried in a browser or
  with a real helper.
- **The bot keeps each server's reported state** (2026-12-02, first part
  of decision 0015). A sealed route, `POST /minecraft/state`, takes a
  helper's whole report: `up` (true, false or null for unknown) and the
  players on, checked (`minecraft/serverState.ts`: names as Minecraft
  allows, each once, nobody on a server that's down), with the helper's
  session: one from a session taken over or lapsed is answered 409 or
  410 as a poll would be, and one sealed before the report kept (it
  arrived late) is dropped, so a stale "down" can't mark chat that
  reaches the game (from review). `HelperHub` keeps it with the session,
  in memory only: `stateOf` answers null (unknown) before a report,
  after a new connect, once the session lapses, and after a bridge is
  regenerated or removed. Nothing sends or reads it yet: the helper's
  reports, the dashboard's status and the ⛔ mark come next. Reports
  share the bridge's 120 requests a minute with polls, so the helper
  should send one at a time, the latest state when the last returns,
  not one per event (from review).
- **The helper reports its server's state** (2026-12-02, second part of
  decision 0015). `bridge.ts` follows the server from its log (up at a
  start, down at a stop or a new crash report, unknown until either is
  read; who's on since the start, from joins and leaves) and gives each
  change, never the same twice, to `onState`; the startup scan gives the
  first. Once paired, `main.ts` hands it to `botClient.ts`'s
  `reportState`, which sends the latest to `POST /minecraft/state` with
  its session, one report at a time and at most one a second (changes
  meanwhile go as one, so a burst of joins can't use up the bridge's
  limit and hold up polls), again after every connect (the bot forgets
  it then), at once when the session changed while one was on its way
  (from review: it would otherwise wait for the next poll answer, up to
  50 s, after a deploy), and a failed one again after the next poll
  answer. Left, from review: a report the bot refuses for good (a 400
  from a version mismatch, or 413 past about 600 players) is retried
  and logged after every poll answer. `docs/MINECRAFT_BRIDGE.md` says the
  bot now hears who's on. Nothing shows it yet. Not tried against a
  real server or the live bot.
- **Refactor after the Minecraft features** (2026-12-03). No behaviour
  change. `core/discord.ts` holds what three copies each did:
  `describeDiscordFailure` (an error without its token-bearing URL),
  `isNoLongerMember`, and `rankChoices` for the three autocompletes.
  `minecraft/bridge/shapes.ts` holds `isObject`, `isPlayerName` and
  `canonicalUuid` for the helper and the bot, importing nothing as the
  helper has no npm install. Pairing deletes a bridge's old webhooks
  through one helper and shares its channel checks with the dashboard's
  pairing; `dashboard/app.ts` folds its repeated form limits, field
  reads, fresh rights checks and `Retry-After`. The tests share a
  `testBridge` fixture and `discordError` builder. `dashboard/pages.ts`
  keeps its shape for the dashboard's frontend work.
- **The server's state on the dashboard** (2026-12-03, third part of
  decision 0015). Each bridge on a server's Minecraft page says whether
  its server is up and who's on, from `HelperHub.stateOf`: unknown (no
  helper connected, one that hasn't reported, an older helper that
  doesn't, or a lapsed session), not yet seen start or stop, down, or up
  with nobody on or the players named. No time beside it, as the helper
  reports on every change, a join included, so the last report isn't
  when the server went up or down. Only the bridge managers see it, as
  the page is theirs (0013). Not tried against a real server or the live
  dashboard.
- **⛔ on chat sent while the server is down** (2026-12-03, last part of
  decision 0015). `minecraft/downMark.ts`, called by the relay, reacts ⛔
  to a message when every bridge it goes to has reported its server
  down (one still up means it reaches that game), and passes it on as
  before. Unknown marks nothing. Pairing asks for Add Reactions in the chat
  channel, but regenerating doesn't, so a bridge paired before can
  still revoke a leaked config (from review); a bridge's settings page names Add
  Reactions or Read Message History when the bot's cached permissions
  there lack them, for bridges paired before. Missing Permissions or
  Missing Access is logged once and stops marking that bridge until its
  chat channel changes or the bot restarts (Discord's invalid-request
  limit), and the settings page says granting it brings the ⛔ back after
  the next restart; Unknown Message and a blocked reaction are ignored.
  Not tried against a real server or the live bot.
- **A refused ⛔ tried again after 10 minutes** (2026-12-03, decision
  0016, the owner's call). A bridge whose reaction was refused with
  Missing Permissions or Missing Access is skipped for 10 minutes
  (`REFUSED_RETRY_MS`), not until a restart, so granting Add Reactions
  brings the ⛔ back without a deploy; the settings page says so. Decision
  0016 also has the bot explain the ⛔ once per outage in the chat
  channel, which follows in its own PR.
- **The ⛔ explained once per outage** (2026-12-03, decision 0016, the
  owner's pick of option B). The first ⛔ Discord takes in an outage also
  gets one post in the chat channel, through the bridge's webhook under
  the server's name, saying the server is down and what the ⛔ means.
  `HelperHub.downSince` tells outages apart: from the first down report
  since the last up, kept across a reconnect. Not posted for a ⛔ Discord
  refused; at most one per bridge every 10 minutes, for a server in a
  crash loop (from review); a gone webhook stops it until regenerating,
  any other failure waits 10 minutes, like the announcement. Not tried
  against a real server or the live bot.
- **Each bridge's down mark, chosen in the dashboard** (2026-12-03,
  decision 0017, the owner's call). A "While the server is down" section
  on a bridge's settings page: the reaction on or off and its emoji (one
  standard emoji), the post on or off, and the fewest minutes between
  two posts (10 by default, 1 to 1440). Defaults are what the bot did, so
  a paired bridge is unchanged (a migration, four columns). With
  reactions off, the post comes at the first message of an outage. The
  10 minutes after a refusal stay fixed, as they guard the whole bot. Not
  tried against a real server or the live bot.
- **Chat marked while the helper is away** (2026-12-03, decision 0018,
  the owner's picks). The same reaction and post, with each bridge's
  settings, while a bridge's helper has no live session, once the bot
  has been up 2 minutes (`AWAY_AFTER_START_MS`), so a deploy marks
  nothing. The post has its own line ("isn't connected to Discord"),
  and a new reason is a new outage. Works with every helper version.
  The settings page's section now covers both. Not tried against a real
  server or the live bot.
- **Chat marked while RCON fails with the server up** (2026-12-04,
  decision 0018's second half). The helper's state report says whether
  chat from Discord reaches the game: false at once after a fault turned
  two-way chat off, and after RCON's 2-minute unreachable alert until it
  connects. The bot marks chat then, with its own line ("Messages posted
  here can't reach … until a problem on its side is fixed"), and the dashboard's Minecraft
  page says so. Needs each host to update `mcbridge`; an older one marks
  nothing, as before. Not tried against a real server or the live bot.
- **Collection tracker storage** (2026-12-04, B2 of
  [Track B](plans/minecraft-ff14-features.md#track-b-collection-tracker)).
  Migration 7 adds the collection tables, and `src/collections/` (its
  own area, the owner's call: nothing in it is specific to FF14) holds
  their storage module and the lookups `/collection`, `/collectionadmin`
  and the dashboard share: an option's id or typed name to a collection
  or item, always within the server, and the autocomplete choices. From
  reviewing the track with the owner (2026-12-04): no member import from
  the spreadsheet, a dashboard collections page in place of the
  multi-select editor, and `category` on `view` and `list`, `item edit`,
  `leave` and `member remove` added. No command yet, so nothing users
  see.
- **`/collection`** (2026-12-04, B3 of
  [Track B](plans/minecraft-ff14-features.md#track-b-collection-tracker)).
  Members mark their own items (`add`, `remove`), `join` and `leave` a
  collection (leaving asks first, with `confirmFirst`), and `view`
  anyone's progress, `list` a collection and see who `needs` an item,
  named without a ping. `item`, `collection` and `category` are
  autocompleted, `add` offering only what the member lacks and `remove`
  what they have. `src/collections/embeds.ts` keeps `view` and `list`
  within Discord's embed limits: a long category split across fields,
  obtained items counted rather than named when everything doesn't fit,
  and past that cut with "…and N more", tested with 500 items of
  80-character names. Not tried on a live server: how the embeds look in
  Discord, and the Leave buttons, are untested there.
- **`/collectionadmin`** (2026-12-04, B4 of
  [Track B](plans/minecraft-ff14-features.md#track-b-collection-tracker)).
  The moderators' command, Manage Server by default: create, rename
  and delete collections; `item add`, `edit`, `remove` and `import` (a
  CSV of `name,category`, up to 256 KiB, read by its own small parser,
  the rows left out named by line); `entry add` and `remove` for another
  member, recording the moderator; and `member remove` for someone who
  left the server. Deleting a collection or an item, and taking a member
  out, ask first with buttons. A server's collections go when the bot
  leaves it. Not tried in Discord: the command, its autocomplete and
  buttons were tested with fakes, and the import's download only against
  a stubbed `fetch`, not Discord's CDN.
- **`/collectionadmin export`** (2026-12-04, B5 of
  [Track B](plans/minecraft-ff14-features.md#track-b-collection-tracker)).
  A collection as a CSV file, the spreadsheet view the group kept: a row
  per member with their name, ID and count, a column per item, `x` where
  they have it. Names come from the bot's member cache, as on the
  dashboard's links page, so a member it hasn't seen since a restart, or
  who left the server, has only an ID. Cells a spreadsheet would run as a formula start with `'`.
  Not tried in Discord: how the file opens in Excel and Google Sheets is
  untested.
- **The `/app` site's setup** (2026-12-05, B6b of
  [Track B](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page),
  decision 0022). `web/`: React 19 and Vite 8 in TypeScript 6.0, tested
  with Vitest in jsdom, with its own dependencies, which the VM never
  installs. A shell page at `/app` says whether the bot is reachable and
  asks for a reload once the bot behind it was redeployed: `/health`
  names the bot's version (the last commit outside `web/`) in a `Bot-Version` header, and
  the page compares it with the first one it saw, not with its own build,
  as the two now deploy apart (0022). CI's `test` job checks and builds
  `web/`; the `deploy` job restarts the bot only when something outside
  `web/` changed since the commit it last restarted on
  (`~/.shrimp-bot-deployed` on the VM), and publishes the site with
  Wrangler only when `web/` changed since the commit Cloudflare's last
  deployment names. Tried live on 2026-12-05: the first publish (the
  token needed no more permissions), the routes, `_headers` on the
  fallback, no Worker invocations counted, and a `web/`-only merge
  (#131) publishing without restarting the bot.
- **`/app`'s collections data** (2026-12-05, B6c of
  [Track B](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page)).
  JSON under `/api/servers/<id>/`, for any member of the server, behind
  the server guard answering in JSON (401 signed out), with one `Origin`
  check on every `/api/` write: a server's collections, one collection's
  page data, and `POST …/entries`, a batch of the member's own ticks,
  applied in one transaction by `applyEntryChanges` after a fresh check
  with Discord, each item checked against the collection, naming only
  what changed so a stale page undoes nothing. Members carry no user ID;
  usernames go to the server's owner only, until B6e's setting. Not
  tried on the live dashboard yet: nothing calls these routes until
  B6f's page.
- **Members' names asked of Discord** (2026-12-05, after B6c of
  [Track B](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page)).
  The collections page's names, by ID over the gateway, which a probe
  on the dev bot showed needs no Server Members intent, so only members
  who left read "Unknown member" after a restart. Sized for a server of
  up to 3000 members: 100 ids a request, at most 20 requests a minute
  across servers (discord.js holds gateway sends past 115 a minute, so
  more would time out), answers kept 10 minutes, a page waiting at most
  1.5 s, the
  bot's cache past the budget (`core/memberNames.ts`). The probe named
  owners, an ordinary member and the bot. Not tried: more than 100 ids
  at once, and the live dashboard.
- **`/app`'s live updates** (2026-12-05, B6d of
  [Track B](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page),
  decision 0020). A collection page's stream of server-sent events,
  `GET /api/servers/<id>/collections/<id>/events`: the page's data when
  it opens and again after each change, from a command or the dashboard
  alike, as collections' storage tells an in-process notifier
  (`core/liveUpdates.ts`) after each write that changed something. A
  comment every 25 s, a reconnect delay varied per stream, the viewer's
  session and rights re-checked once a minute at an offset of its own, 4
  streams an account and 100 in all in place of the per-account count,
  and a `restarting` event at shutdown, which ends the streams before
  closing the server. Two choices made in building it: the stream itself
  sends the data when it opens, rather than the page loading it before,
  so a change between the two isn't missed and a reconnect costs no
  account request; and the page's client (`web/src/liveData.ts`, for
  B6f's page) counts a stream sending nothing within 15 s as failed, the
  case of Cloudflare holding events back. Node's `requestTimeout` doesn't
  cut a stream (probed on Node 24.21). Tried live on 2026-12-05 by the
  owner, with `curl -N` and a session cookie, as no page opens a stream
  until B6f: a `/collection add` in Discord arrived as a `page` event
  through Cloudflare and the tunnel, and the stream stayed open for over
  an hour on its comments, past Cloudflare's 125 s. Not tried: a
  browser's `EventSource`, and the `restarting` event across a deploy.
- **Who sees usernames, the setting** (2026-12-05, the first of B6e's
  three PRs, of
  [Track B](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page),
  decision 0021). A migration (`collection_guild_settings`, and
  `collection_username_roles`, a row per role), its storage, and a
  `seeUsernames` right worked out with the others from the guard's one
  fetch: the owner, a chosen role (at most 10), or Manage Server if the
  owner allows it, none in timeout. The owner's `GET`/`POST
  /api/servers/<id>/collection-settings` (JSON, `owner`, a fresh check
  before saving, roles only from those offered), a role Discord reports
  deleted taken off the list, and the settings deleted with the
  server's collections when the bot leaves. A choice made in building it:
  the right comes with the 30 s answer, like the allowed bridge role,
  rather than the settings being read on each page, so a change reaches
  a page within 30 s and an open stream at its next re-check. Not tried
  on the live dashboard: nothing calls the routes until the settings
  page.
- **Who sees usernames, the settings page** (2026-12-05, the second of
  B6e's three PRs, of
  [Track B](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page),
  decision 0021). `/app`'s first page beyond the shell, at
  `/app/servers/<id>/collection-settings`: the owner ticks Manage
  Server and up to 10 roles, and saves the setting whole. Two choices
  made in building it: the app tells its pages apart by matching the
  path itself (`web/src/routes.ts`), not with a router library, which
  would be a runtime dependency; and nothing links the page yet, so
  the owner opens it by its address until B6f's `/servers` changes.
  Not tried on the live dashboard or against a running bot: the tests
  fake the bot's answers.
- **Who sees usernames, an "Unknown member"'s** (2026-12-06, the last
  of B6e's three PRs, of
  [Track B](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page),
  decision 0021). For a viewer who may see usernames, a member the
  page can't name (who left) is asked of Discord by ID (Get User,
  `core/usernames.ts`). A probe on the dev bot with the owner's OK
  showed it answers an ordinary account sharing no server with the bot,
  and that every user id shares one rate-limit bucket of 30, so the
  lookups are capped at 10 a minute across servers as well as kept an
  hour each; a deleted account (Unknown User) is kept as having none.
  A choice made in building it: the names and usernames share the
  page's one 1.5 s wait rather than each having one, so a page still
  answers within the dashboard's 2 s grace at shutdown; a username late
  for one read is there at the next. Not tried on the live dashboard:
  no page shows the data until B6f.
- **A moderator's change pings the member** (2026-12-06, B7 of
  [Track B](plans/minecraft-ff14-features.md#track-b-collection-tracker),
  decision 0023). `/collectionadmin entry add`, `entry remove` and
  `member remove`, when they change something, reply in the open in the
  command's channel, pinging only the member; where the member couldn't
  see it they change nothing and tell the moderator privately, and a
  notice Discord refuses leaves the change, telling the moderator.
  `entry remove` no longer joins a member who isn't in the collection;
  `member remove` for someone who left the server stays private. A
  probe on the dev bot with the owner's OK, before the code: the
  permissions Discord sends for a picked member matched discord.js's
  `permissionsFor` in channels; a ping in a channel the member can't
  view didn't notify them; the reply went out with the bot's Send
  Messages denied; and in a private thread the member wasn't in, the
  permissions were the parent's (View Channel), the bot had no copy of
  the thread, and the ping neither notified nor added them. So private
  threads are refused outright (the owner's call, 2026-12-06, over
  asking Discord for the thread's members). Not tried live: the open
  follow-up after `member remove`'s private confirmation, and the
  commands themselves on the dev bot.
- **The collections page** (2026-12-07, B6f of
  [Track B](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page),
  as revisited with the owner on 2026-12-06, in one PR at the owner's
  call of 2026-12-07). `/app/servers/<id>/collections/<id>`: the member
  summary (100 rows at a time, a search, usernames to copy for those who
  may see them), the grid (everyone's column at 10 members or fewer, else
  up to 10 pins kept in the browser by name), filters, the stream's
  status, the Join button, and ticks in batches (`web/src/ticks.ts`);
  `/app/servers/<id>/collections` lists a server's collections, and
  `/servers` links both, and the owner's settings page. On the bot: each
  member's ticks as a base64 bitset, the page sent as `{ you, page }`
  with the page built and serialised once per change for every stream
  that sees the same thing (`dashboard/sharedReads.ts`, `changeCount` in
  `core/liveUpdates.ts`), the join route, and ticks refused until joined.
  Two choices made in building it: only a read after a change shares a
  build, and only one made since that change, so a page load, a
  stream's opening read and a re-read after the viewer's rights changed
  build afresh (a time window would have handed a page its username
  late, against B6e's "there at the next read"); and the database is
  read before the wait for names, so a shared build that outlasts its
  streams touches nothing after shutdown closes the database. Not tried
  live: the page itself, in a browser against the running bot (the tests
  fake the bot and the stream), a browser's `EventSource`, ticks sent as
  a tab closes, and the sticky columns on a phone.
- **Admin and moderator roles, on the bot** (2026-12-07, D2a-2 of
  [Track D](plans/minecraft-ff14-features.md#d2a-server-settings),
  decision 0025). A `settings/` area holds a server's settings every
  feature reads: whether Manage Server counts as admin (off by default,
  the owner's call), the notices channel, and its admin and moderator
  roles, one tier a role. The migration to version 10 copies each bridge's allowed role
  in as an admin role and drops `minecraft_guild_settings`. The
  dashboard's rights are tiers from the guard's one fetch: admins (the
  owner, Administrators, admin roles, Manage Server if counted) have the
  reminders and Minecraft pages, which were Manage Server's and the
  bridges' owner and allowed role's; the owner and Administrators change
  the admin role, on the Minecraft role page until D2a-3's settings page
  replaces it. One choice made in building it: the `/api/` settings
  routes moved to D2a-3, with the page that uses them. Tests: the route
  access tests were filtering by the levels that went (`server`,
  `bridges`), so they'd have passed testing nothing; `tsc` caught it,
  and they now cover the new levels, each tried with a user who has
  another right. Not tried live: the migration on production's
  database, and the pages with a real member's roles.
- **The server settings' routes** (2026-12-07, D2a-3a of
  [Track D](plans/minecraft-ff14-features.md#d2a-server-settings),
  decision 0025). `GET`/`POST /api/servers/:guildId/settings`, an
  admin's: the Manage Server switch and the admin and moderator roles,
  saved whole in the order sent, a role in one tier at most. An admin by
  role or Manage Server changes the moderators only; a change to the
  admins or the switch is the owner's and Administrators' (403
  otherwise), asked afresh. The route access tests now handle `admin`
  routes under `/api/`, answering in JSON. Two choices made in building
  it: D2a-3 split in two, the routes before the page; and the notices
  channel's setting moved to B8, its first user. Not tried live.
- **The server settings page** (2026-12-07, D2a-3b of
  [Track D](plans/minecraft-ff14-features.md#d2a-server-settings),
  decision 0025). `/app/servers/<id>/settings`, an admin's: each of the
  server's roles is no access, moderator or admin, and a switch makes
  Manage Server admins; the owner and Administrators change the admins,
  other admins see that part greyed out and change the moderators. It
  replaces the Minecraft role page, which goes with `setAdminRoles` and
  the `change-admins` route level; the Minecraft page and `/servers` link
  it. One choice made in building it: the sidebar split off as D2a-3c,
  as it needs a route of its own. Not tried live.
- **A server's pages beside each `/app` page** (2026-12-07, D2a-3c of
  [Track D](plans/minecraft-ff14-features.md#d2a-server-settings)).
  `GET /api/servers/:guildId`, any member's, answers the server's name
  and which of its pages the viewer may open, from the guard's own
  answer; `/app`'s server pages list them beside the page (above it on
  a phone), the one open marked. The bot's own pages (reminders,
  Minecraft) are linked, and keep their own links until they move to
  React. Not tried live, nor on a phone.
- **`/collectionadmin` by the server's tiers** (2026-12-07, D2a-4a of
  [Track D](plans/minecraft-ff14-features.md#d2a-server-settings),
  decision 0025). Its catalog subcommands are the admins', `entry` and
  `member` the moderators'; anyone else Discord lets run it is refused
  privately, told where the roles are chosen. A member with Manage
  Server alone, who could use the whole command before, is refused it
  until the server makes them an admin or moderator (by role, or the
  Manage Server switch); decision 0025's Consequence now says so (the
  owner's call, 2026-12-07). `export` is the admins' alone, as it hands
  over every member's progress with their IDs (the owner's call,
  2026-12-07). Not tried live.
- **Command access on the settings page** (2026-12-07, D2a-4b of
  [Track D](plans/minecraft-ff14-features.md#d2a-server-settings),
  decision 0025). For `/reminder` (the admin roles), `/recruit` and
  `/collectionadmin` (the admin and moderator roles), the roles that
  can't use it in Discord yet, read with the bot's own token and judged
  by Discord's flowchart for command permissions (in its docs repo,
  `images/new-permissions-flowchart.svg`; the docs' text doesn't say how
  the levels combine): a role allowed for the bot as a whole still
  needs Manage Server, so the step says to allow it on the command
  itself. Loads after the rest of the page, again after a save and on
  "Check again"; the step alone when Discord can't be read. The owner
  saw the section working on a production server after the deploy
  (2026-12-07); the flowchart's rule that a bot-wide
  allow doesn't get past the default permission was then tried on the
  dev server (decision 0025's Context, fifth probe): it holds.
- **The notices channel on the settings page** (2026-12-07, B8b of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decisions 0024 and 0025). An admin chooses where the bot will tell
  members of a moderator's dashboard change (B8c): a text or
  announcement channel they can view and send in, or none. One the bot
  can't post in may be chosen, and is marked with what to grant it; a
  channel set that was deleted is said so (nothing clears it, as
  decision 0024 says), and one the admin can't see isn't named.
  `GET`/`POST /api/servers/:guildId/settings/notices-channel`, apart
  from `/settings`: the admin's own permissions in each channel need
  them fetched afresh from Discord, which the rest of the page doesn't
  wait on; a save asks Discord twice (the rights, then the member).
  `src/settings/noticesChannel.ts` holds the checks B8c's Save reuses.
  The route access tests now build an app per test, as two more routes
  took one account past its 30 requests a minute. Not tried live: the
  bot's and the admin's permissions from `permissionsFor` on a real
  server.
- **A moderator's Save, the bot's half** (2026-12-08, B8c of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decision 0024). `POST /api/servers/:guildId/collections/:collectionId/members/entries`,
  a new `moderator` access level: a batch of another member's entries,
  the member named by place and joining time, every check before the
  write (the moderator afresh, the member list unchanged, the notices
  channel set and the bot able to post there, the member in the server
  and able to see it), then one transaction recording the moderator in
  `updated_by`, and one message in the notices channel pinging only the
  member and naming every item, fitted to 2000 characters. The page's
  data gains `canModerate` and, for a moderator, `joinedAt`. Two choices
  made in building it: `joinedAt` goes beside the shared page, not in
  its members, so a moderator's page adds no build (the plan's question
  about shared builds); and the Save's answer names no channel, as the
  moderator may not see it. B8c split in two at the plan's leave, the
  page's edit mode next. Tried live by the owner (2026-12-08), with the
  page's edit mode below: a ping in a message the bot sends reaches the
  member, and the bot's and the member's permissions from
  `permissionsFor` hold on a real server.
- **A moderator's edit on the collections page** (2026-12-08, B8c of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decision 0024), which finishes B8c. Edit beside each other member, in
  the summary and on each grid column, for a moderator: their column
  becomes tickable (added to the grid if not pinned), changes marked
  until Save or Discard, one member at a time, and `beforeunload` while
  changes wait. The page says what a Save did or, naming the member,
  why nothing was saved, linking the settings page for the notices
  channel's refusals. One choice made in building it: opening another
  member with changes pending disables their Edit rather than asking
  in a dialog, as the plan put it. The owner tried a Save on the live
  dashboard (2026-12-08): it works, the notice reaching the member in
  Discord.
- **Taking a member out on the collections page** (2026-12-08, B8d of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decision 0024). `POST /api/servers/:guildId/collections/:collectionId/members/remove`
  (`moderator`), with the Save's checks, except that a member who has
  left the server is taken out without a notice (decision 0023's
  exception); `takeOutMember` checks the joining time again in its
  transaction, so a member who left and joined again meanwhile isn't
  taken out. The notice's text is shared with `/collectionadmin member
  remove` (`memberRemovedNotice`), whose words don't change. On the
  page, **Take out of this collection…** in the edit bar, with a
  confirmation naming how many items the member has. One choice made in
  building it: the button sits in the bar of the member being edited,
  offered only with no changes waiting, rather than beside every Edit
  as the plan put it, so the summary and grid don't double their
  buttons. The owner tried it live (2026-12-08): the notice reached the
  member in Discord, and the bot's and the member's permissions from
  `permissionsFor` held. Not tried live: a member who has left the
  server, answered as Unknown Member by the fetch and taken out without
  a notice.
- **The catalog's collections, the bot's half** (2026-12-08, B8e of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decision 0025). For a server's admins, as `/collectionadmin create`,
  `rename` and `delete`: `POST /api/servers/:guildId/collections`,
  `…/:collectionId/rename` and `…/:collectionId/delete`, each checking
  the admin afresh (decision 0012), and `GET …/:collectionId/catalog`,
  the Catalog page's lean read (the items without anyone's entries, and
  how many members; how many have each item comes with B8f, whose
  confirmations need it). The list's and the collection page's data
  gain `canAdmin`. One
  choice made in building it: deleting answers `{ deleted }`, false if
  it had gone already, rather than 404, as another admin may have
  deleted it while this one confirmed. B8e split in two as B8c was, the
  page next, which also offers an admin the collections page before
  there's a collection, to create the first (held back from this half,
  whose list page would only point them to `/collectionadmin`).
- **The Catalog page, and New collection** (2026-12-08, B8e of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decision 0025), which finishes B8e. For an admin, the collections
  list offers **New collection**, opening the new one's Catalog page,
  and no longer goes straight to the only collection; the collection
  page links **Edit the catalog**. The Catalog page,
  `/app/servers/<id>/collections/<collection>/catalog`, renames the
  collection, deletes it after a confirmation naming how many items and
  members go, and lists its items by category, read-only until B8f. An
  admin is offered the collections page, on `/app` and `/servers`,
  before there's a collection (held back from the bot's half). The list
  page's empty state names admins rather than moderators, as decision
  0025 has it. Not tried live.
- **The catalog's items, the bot's half** (2026-12-08, B8f of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decision 0025). For a server's admins, as `/collectionadmin item add`,
  `edit` and `remove`: `POST …/collections/:collectionId/items`,
  `…/items/edit` and `…/items/remove`, each checking the admin afresh
  (decision 0012); removing takes several items at once, in one
  transaction (`deleteItems`), skipping those gone meanwhile. The
  catalog's read gains how many members have each item
  (`getObtainedCounts`), for Remove's confirmation. Restarts the bot
  only; the page next, as B8c and B8e were split. Not tried live.
- **Items on the Catalog page** (2026-12-08, B8f of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decision 0025), which finishes B8f. **Add an item**, its category
  box offering the collection's categories; each item's **Edit** in
  place; and a box per item, with one for every item, and **Remove N
  items…**, after a confirmation naming how many entries go. The items
  are a table in the collection's order with how many members have
  each, replacing B8e's read-only list by category. Each change reads
  the catalog again, so a chosen item removed meanwhile drops out of
  the choice. Publishes the site only. Not tried live.
- **The catalog's CSV, the bot's half** (2026-12-09, B8g of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decisions 0021 and 0025). For a server's admins, as `/collectionadmin
  item import` and `export`: `POST …/collections/:collectionId/import`,
  the file's bytes as `text/csv`, up to 256 KiB, UTF-8 or refused as
  the command refuses it, checking the admin afresh; and `GET
  …/:collectionId/export`, the command's spreadsheet without the member
  ID column (the owner's call of 2026-12-08), members named as on the
  page, "Unknown member" with their place where Discord hasn't named
  them, counted in an `Unnamed-Members` header for the page to say so,
  as soon after a restart a large collection's names take Discord a
  minute. `exportCsv.ts` reads the rows (`readExport`) apart from writing
  them (`exportCsv`), so the route reads the database before waiting on
  Discord for names; the command's file is unchanged. Restarts the bot
  only; the page next. Not tried live.
- **The spreadsheet on the Catalog page** (2026-12-09, B8g of
  [Track B](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
  decisions 0021 and 0025), which finishes B8g and B8. **Import** a
  CSV of items, checked for its size and extension before it's sent,
  and sent as `text/csv` whatever type the browser gives it (Excel on
  Windows types a `.csv` otherwise); the outcome in the command's
  words. **Download CSV**, fetched rather than linked, saving the file
  under the name the bot gives and saying how many members Discord
  hadn't named yet, with a retry in a minute. Publishes the site only.
  Not tried live: the download's save in a real browser, and how the
  file opens in Excel and Google Sheets.
- **Agent handoff files** (2026-12-08, decision 0026, proposed). The
  agent instructions move from `CLAUDE.md` to `AGENTS.md`, which Codex
  CLI and Antigravity CLI read too; `CLAUDE.md` imports it. A "Handoff
  between agents" section, `docs/status.md` updated in every commit,
  agents' branches named `<agent>/<type>-<what>`, and the
  `agent:claude`, `agent:codex` and `agent:free` issue labels, as in the
  owner's other repositories. No runtime change.
- **Refactor after B8** (2026-12-09). No behaviour change.
  `collections/messages.ts` holds `shown`, `itemCount` and the two
  notices to a member, which the dashboard imported from
  `/collectionadmin`'s helpers; `/collection` uses the same `shown`.
  `collectionsApi.ts`'s eight body readers share one object guard, and a
  test feeds each of them bodies that aren't objects, which only three
  were tested with. The collections list counts members in SQL rather
  than reading every member's row. `dashboard/app.ts`'s collection routes
  share `jsonBody` (with the settings routes), `refusedAfresh` (decision
  0012's fresh check, with the moderator or admin right) and
  `storageRefusal`. The suite's count (2392 tests, under 8 s) is mostly
  table-driven cases, one per route and rule, kept as they are.
  `test/dashboard/catalog.test.ts` checks every catalog write past the
  guard (body type, timeout, role taken) in one table of seven, which
  replaced 13 tests that each checked one route (#166). Then
  `GuildCommandInteraction` is declared once, in `core/types/command.ts`,
  rather than in five helpers files; `/collection needs` counts members;
  and two moderator-route tests that repeated `servers.test.ts`'s "by
  right" (a member with no right answered 404) are gone.

- **The Server Members intent** (2026-12-10, R1 of
  [`plans/role-automations.md`](plans/role-automations.md), decision
  0027). The bot requests `GuildMembers` with `Partials.GuildMember`;
  nothing listens to member events yet. A connection Discord refuses for
  good (a privileged intent not switched on, close code 4014) logs the
  Developer Portal switches to turn on and stops with exit 0
  (`core/gatewayClose.ts`), so systemd doesn't log in every 5 s against
  Discord's daily session-start limit: on the first login a 4014 also
  rejects `login()` (found by the reviewer), which no longer exits 1. A
  second shutdown waits for the one under way. Comments that said the
  bot isn't told of members leaving or changing roles now name the real
  gap, a gateway disconnection starting a new session. Tried on the dev
  application: the login with the intent, a role change arriving as
  `guildMemberUpdate` for an uncached member, and completing onboarding
  arriving as a member update with `COMPLETED_ONBOARDING` (the plan's
  findings). Not tried: the 4014 stop itself (it needs a switch turned
  off), and the production login, which the deploy checks.

- **Automations' spec and storage** (2026-12-10, R2 of
  [`plans/role-automations.md`](plans/role-automations.md), decision
  0028). No behaviour change: nothing creates or runs an automation yet.
  `src/automations/spec.ts` types the spec (the member triggers, the
  `has_roles`, `lacks_roles` and `is_bot` conditions, and the `wait`,
  `check`, `post`, `add_roles` and `remove_roles` steps) and
  `parseSpec`, the one check of its shape: unknown kinds and fields are
  refused, each refusal naming its field for the page; limits of 10
  conditions, 10 steps, 10 roles a list, 2000-character messages and a
  year of waits in all; at least one step that does something, and the
  last step one (a trailing wait or check would hold the member's run
  for nothing). `rolesNamedBy` (what a deleted role pauses) and
  `rolesChangedBy` (what the admin saving must be able to manage) list
  a spec's roles.
  `src/automations/storage.ts` keeps them (migration 10): names unique
  per server, 25 a server, the admin's switch apart from a pause (which
  turning one on clears), pauses by a deleted role, and a stored spec
  failing its check skipped and logged. SQLite refuses malformed JSON and
  derives `trigger_kind` from the spec (a generated, indexed column).
  Departures from the plan's sketch: no foreign keys, as elsewhere
  (`foreign_keys` is off; storage deletes rows together); the runs and
  role holders' tables come with the runner (R3), designed with it;
  names unique per server; and the spec's shape limits beside
  `parseSpec` in `spec.ts`, the server's own (25, names) in
  `storage.ts`.

- **Automations: member events** (2026-12-10, R3a of
  [`plans/role-automations.md`](plans/role-automations.md), decisions
  0027 and 0028). Member events start runs; nothing carries them out
  yet (R3b), and nothing creates an automation (R4, R5). A role gained
  or lost is told from the member's roles against a record of who
  holds each watched role (migration 11), never from discord.js's old
  member. A role starts counting once seeded, its holders recorded
  without firing, so turning an automation on fires for nobody already
  holding it. A join fires once past rules screening, on the update
  that clears it if need be, even across a restart. A member leaving
  ends their runs and is forgotten; a deleted role pauses the
  automations naming it; leaving a server deletes everything. On
  startup each server with automations fetches its members and catches
  up, in one transaction, from discord.js's cache once the fetch is
  done (so members joining or leaving meanwhile aren't undone): a
  watched role deleted meanwhile pauses its automations rather than
  firing losses, unseeded roles are seeded, gains and losses while the
  bot was down fire, members gone are forgotten, screening cleared
  joins. @everyone isn't counted as a role. Joins while
  the bot was down aren't caught up: nothing records who was a member.
  One run a member per automation at a time; at most 30 runs an
  automation a minute, the first drop logged at once, the rest
  counted. Screened joins are kept only in servers with automations. The plan's R3 is
  now R3a and R3b, and the bot-caused marker and depth guard move to
  R6, with the steps that change roles.

- **Automations: the runner** (2026-12-10, R3b of
  [`plans/role-automations.md`](plans/role-automations.md), decision
  0028). The scheduler's 60 s check now carries due runs through their
  steps, up to 100 a poll, soonest first: a `wait` sets when the next
  step is due; a `check` fetches the member afresh (a check-in comes 30
  days on) and ends the run quietly if it doesn't hold or they've left;
  a `post` fills `{user}`, `{role}`, `{server}` and `{days}`, cuts to
  2000 characters and pings only the member, filled in one pass with
  the server's name shown as written. Progress is saved after each
  step, so a step already posted isn't posted again. A channel gone or
  a refusal (Missing Permissions, a deleted channel, a member lookup
  refused) pauses the automation with its reason, the run waiting at
  its step until an admin resumes it; each step first checks it's still
  on and not paused, so one refusal in a batch is the only one. Network
  errors and 5xx, a server in an outage or not found, put the run a
  minute later, behind the others. A stored spec failing its check
  pauses the automation and keeps its runs. A shutdown stops a run
  between steps. Channels are looked up in the automation's own server
  only. A step
  edited away ends the run; a role step pauses ("comes in a later
  update", R6). A run due now starts at the next poll, within a minute.
  Still nothing creates an automation (R4, R5).

- **Automations: the API** (2026-12-10, R4 of
  [`plans/role-automations.md`](plans/role-automations.md), decisions
  0012, 0020, 0025 and 0028). `/api/servers/:guildId/automations`, for
  admins: the page (the server's automations with their runs under way,
  every role but @everyone with whether this admin may give it, the
  channels they may post in, and the limits), create, edit, the switch
  and delete. Every change checks the admin afresh and fetches them for
  their roles and permissions: the spec through `parseSpec` (a refusal
  names its field), each role the server's and not @everyone, each role
  a step gives or takes one they could give in Discord (the owner any;
  others with Manage Roles one below their highest; never an
  integration's, which can still be watched), each channel one they
  could post in. A save that starts watching a role catches the server
  up (`seedAutomations`, not awaited, one at a time a server, tried
  again at the next save if it failed), so it counts at once. Switching
  one on checks its roles as a save does, so an admin can't switch on
  what gives a role they couldn't; switching off is anyone's. Tied role
  positions break by ID, as discord.js does. Storage's writers tell the
  page's topic, the runner's pauses included; an edit while a run's
  step waits on Discord stops that run's old steps. The owner's calls
  (2026-12-10): an edit to the trigger or steps ends the runs under way
  (a name or conditions alone keeps them); a run posts at most 3 times;
  a post in a channel the admin can't view is shown to them as hidden,
  neither its channel nor its message, and that automation isn't
  editable by them (its switch and delete are). Still
  no page (R5) and no stream route for it.

- **Automations: the page, read and switch** (2026-12-10, R5a of
  [`plans/role-automations.md`](plans/role-automations.md), decisions
  0019, 0020 and 0028). `/app/servers/:guildId/automations`, for
  admins, live over `GET /api/servers/:guildId/automations/events`:
  each automation in words (its trigger, conditions and steps, waits in
  days, hours or minutes, roles and channels by name, a post in a
  channel they can't view as hidden), on, off or paused with its
  reason, the members part way through it; Switch off, Resume (a paused
  one switched on, clearing the pause), Delete after a confirmation.
  The stream fetches the admin as it opens and at each minute's
  recheck, not at every change, rereading only when what they'd see
  changed. Reached by its address alone: the server's navigation links
  it in R5b, with the editor and templates, once admins can create one.

- **Automations: the editor and templates, and with them the role
  check-in** (2026-12-10, R5b of
  [`plans/role-automations.md`](plans/role-automations.md), decision
  0028; Track E's E2). The Automations page is in each server's
  navigation for its admins (`automations` in the server summary), and
  creates and edits them: a name, the trigger and its role, conditions,
  and steps (a wait in minutes, hours or days, a check, a post with its
  channel and the placeholders explained), each step moved or removed.
  New automation starts from the **role check-in** (30 days after
  getting a role, still holding it, a post asking whether it's still
  right, worded for any server, linking Channels & Roles; the check
  follows the trigger's role), a **welcome**, or nothing. The form names what's missing
  before anything is sent (in its own numbering, the bot's limits on
  a spec's shape included), and the bot's refusals beside their field;
  roles and channels no longer offered are cleared as it opens, with a
  note; moving and removing steps keep focus and say what they did;
  one deleted while it's being changed closes its form, said;
  editing one whose trigger or steps change says first how many members
  part way through it that ends. One with a post the admin can't see
  isn't offered for editing. No role steps yet (R6), so the "this bot's
  own changes" checkbox isn't shown either. Tried end to end on the dev
  application (2026-12-10, a check-in with a 2-minute wait, saved
  through storage's checks as the API saves one): the startup catch-up
  seeded the role with its holders and started nothing; removing and
  adding the role back started a run; the wait, the check (the member
  fetched afresh) and the post followed, about 3 minutes after; the
  post's placeholders filled (`{user}` and `{role}` as mentions,
  `{server}`, `{days}` 0), Discord recording only the member as
  mentioned (no role, no @everyone). Not tried live: the editor against
  the bot (its local login isn't set up; the web tests cover it), and
  `<id:customize>`'s look.

- **Automations: role steps, and with them join roles** (2026-12-10, R6
  of [`plans/role-automations.md`](plans/role-automations.md), decision
  0028; one PR, the owner's call). Steps give and take roles (Discord's
  add and remove, one request a role, the automation's name as the audit
  log reason); a member gone ends the run, a refusal (Missing
  Permissions: no Manage Roles, or the role at or above the bot's; a
  role deleted) pauses the automation, a network failure is tried a
  minute later. Each change is noted first as the bot's
  (`automations/botChanges.ts`, in memory, for 30 s from Discord's
  answer; kept through a timeout or 5xx, which may still have changed
  the role, and the audit log reason cut to Discord's 512 URL-encoded
  characters), so the member update
  that follows starts only the automations whose "this bot's own
  changes" box is ticked, one deeper than the run that made it; past 3
  it's dropped and logged (runs' `depth`, migration 12). Other bots'
  changes count as a person's, and so does one the startup catch-up
  finds. A save that would let automations give and take roles in a
  circle, with the server's others (switched off ones too, so switching
  one on can't close a loop: the owner's call), is refused, naming them
  (`automations/loops.ts`; conditions aren't read, so it may refuse a
  pair that never loops; never an automation with itself). The page
  says which roles the bot can give (`botCanGive`, `botManagesRoles`)
  and warns, on each automation and beside a step, when it can't; the
  editor gives and takes roles (only those the admin could give), shows
  the box for role triggers, and starts from a **join role** template
  (joins, not bots, one role to choose). Automations with role steps are
  now editable on the page. Not tried live yet: a join role given after
  screening, a chain with the box on and off, a role above the bot
  pausing, and whether Discord sends a member update for a role the
  member already had (if it does nothing, the bot's note lapses after
  30 s).
- **Refactor after automations** (2026-12-11, the owner's ask: the code
  added since #167, and values features could share). No behaviour
  change but where noted. First, shared Discord values in
  `core/discord.ts`: `isSnowflake` (the automation spec's and the
  notices channel reader's two copies), `isAbove` and `highestFirst`
  (the settings and usernames role pickers sorted by position alone; a
  tie between two roles at one position now lists the older first, as
  the Automations page and Discord do), and the spec's message limit as
  `DISCORD_MESSAGE_LIMIT`; the spec's waits added up once
  (`minutesWaitedBefore`, for `parseSpec`'s year and the runner's
  `{days}`). Then one reader of `/api`'s JSON bodies,
  `dashboard/requestBody.ts` (`jsonBody`, `notJson`, and `fieldsOf`, now
  also behind the automations and settings readers, which each checked
  for an object their own way). In `/app`, one way of asking the bot,
  `web/src/api.ts` (`askBot`, `namedErrors`, `postJson`, `isRecord`), in
  place of seven modules' copies, each module keeping its own answers;
  and the role and channel choices' types in `web/src/choices.ts`. Then
  the channels an admin may point the bot at, in `core/postChannels.ts`
  (`channelChoices`, `adminMayChoose`, `botCanPostIn`, `memberCanView`):
  the Automations page's post steps used the notices channel's, from
  `settings/noticesChannel.ts`, which keeps the setting itself. Last,
  the Automations routes out of `dashboard/app.ts` (1993 lines, 1812 after), word
  for word, into `dashboard/automationsRoutes.ts`, registered as the
  Minecraft helper's are, with what they share with the other routes
  passed in.
- **Who sees usernames follows the server's tiers** (2026-12-11; decision
  0029, superseding 0021 in part). The owner first moved three
  single-feature settings onto the server settings page (#185 to #187),
  then cancelled them that day: a setting used by one feature stays with
  it. Instead, members' usernames on the collections page go to the
  server's moderators, its admins included (`seeUsernames` is the
  moderator tier, `dashboard/access.ts`), and the owner's own setting
  goes: its page (`/app/servers/<id>/collection-settings` now opens the
  collections), its routes, the navigation and `/servers` links, the
  role-delete handler, and its two tables, dropped by migration 13 (not
  additive; agreed with the owner). The dashboard's `owner` route level
  and right went with its last routes. `collectionSettings` stays in a
  server's pages, always false, for a site built before this. Not tried
  live.
- **`/recruit` by the server's moderator tier** (2026-12-12, F0b of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0030). Every
  subcommand checks `tiersOf` in code, as `/collectionadmin` does: the
  owner, Administrators, the admin and moderator roles, and Manage Server
  only while the server counts it. Anyone else is refused ephemerally,
  and the name autocomplete offers them nothing. Before, Discord's Manage
  Server gate was the only check, so a member with Manage Server alone
  loses `/recruit` while the server's switch is off. Not yet tried on a
  live server.
- **The FFXIV page's follow-ups routes** (2026-12-12, F1a of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0030).
  `GET`/`POST /api/servers/<id>/ffxiv/follow-ups` for the server's
  moderators (`dashboard/ffxivRoutes.ts`), by `/recruit config`'s rules
  plus a channel the moderator can send in, from #187's closed branch
  (`ffxiv/recruit/followUpSettings.ts`), moved from the settings page's
  admins to the moderators; a save asks Discord afresh and resumes paused
  follow-ups. `GET /api/servers/<id>` gains `pages.ffxiv`. Not tried
  live; no page uses the routes until F1b.
- **The FFXIV page in `/app`** (2026-12-12, F1b of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0030).
  `/app/servers/<id>/ffxiv`, **FFXIV** in a server's navigation for its
  moderators, with the trial member follow-ups section from #187's
  closed branch (`web/src/FollowUpsSection.tsx`, `followUps.ts`): the
  channel, ping role and days, what the bot lacks, a pause and resuming
  it, a channel set the moderator can't see left unnamed. `/recruit
  config` still works beside it. The server list (`/servers`) doesn't
  link the page yet, as it doesn't the Automations page, and lists only
  servers where the viewer is an admin: a moderator reaches it from the
  Collections page's navigation where the server has a collection, or
  else by its URL, until F1c (next) lists it. Not tried live.
- **`/servers` lists moderators' servers and links every page**
  (2026-12-12, F1c of [`plans/ffxiv-page.md`](plans/ffxiv-page.md), the
  owner's ask). A server where the user is a moderator, admins included,
  is listed, linking the FFXIV page; an admin's also link Automations,
  which the list had left out. The links follow `/app`'s navigation's
  order, the server's name linking the first. Not tried live.
- **`/recruit`'s hints name the FFXIV page** (2026-12-12, F1d of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0030). The
  notices about follow-ups not set up or paused (`add`, `list`, `edit`,
  `snooze`, `config`) name the dashboard's FFXIV page beside `/recruit
  config channel:`, linked to the server's page where the bot has a
  dashboard (`core/dashboardUrl.ts`, which login now reads
  `DASHBOARD_URL` through too) and named alone where it hasn't. `add`'s
  `days` description names the page, so `/recruit` is re-registered.
  Not tried live.
- **Lodestone sources verified** (2026-12-12, C0 of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md)). The news API's six
  categories, five locales and `/news/all` (one request per locale), its
  terms (non-commercial, attribution appreciated, refreshed every 10
  minutes, no stated rate limit), and the official Atom feeds, which
  carry each post's body. Found: French and Japanese maintenance posts
  come without times, German ones' times and follow-up titles are
  unreliable, times can be wrong as well as missing, the API can miss a
  post the feed has, IDs differ per locale, and an unknown locale
  answers NA's items. Real responses in `test/ffxiv/lodestone/fixtures/`;
  Track C's Data source corrected.
- **The Lodestone source client** (2026-12-12, C1 of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md)). `ffxiv/lodestone/source.ts`
  holds the locales, categories, `NewsItem` and the `NewsSource`
  interface the poller (C2) will read through, so the Atom feed could be
  added later without touching it; `lodestoneNews.ts` reads every
  category of a locale from Lodestone News in one request, with a 10 s
  timeout and a `User-Agent` naming the bot. An unknown locale is never
  fetched; a refused, non-JSON or misshapen answer throws one error
  naming the locale; a malformed item or one without an `https` URL is
  left out and counted, the rest kept. Tested against C0's fixtures.
  Nothing calls it yet.
- **The Lodestone poller** (2026-12-12, C2 of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0031 proposed).
  Migration 14 adds the Lodestone tables (`ffxiv/lodestone/storage.ts`):
  each server's locale and the moderators' toggle, its subscriptions
  (paused with a reason rather than deleted), every post seen per locale,
  when each locale was last read, and deliveries. `poller.ts`, a
  scheduled check, reads each locale some server follows once every 10
  minutes (:08, :18, …), posts each new item to the servers following its
  category (`newsEmbed.ts`: linked title, summary, image, a maintenance's
  window in members' time zones, the chosen role pinged above it), records
  it, and tells `newsEvents.ts`, which nothing listens to yet. No flood:
  a locale's first read, or one after a gap past a day, records without
  posting, and a server gets only posts that appeared after it
  subscribed. A post refused for its channel pauses the subscription,
  one refused for itself is skipped; other failures are tried at the
  next read for a day; shutdown finishes the send under way.
  The client's left-out warning now logs only when its count changes.
  Not tried live: nothing subscribes until C2b. **Tried live** (the
  owner, 2026-12-15): posts reach the dev server's channels as intended.
- **The Lodestone section's routes** (2026-12-13, C2b1 of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md); decision 0031 accepted).
  Under `/api/servers/:guildId/ffxiv/lodestone`: the admins turn a
  category on (a channel they can send in, a role they could ping
  there) or off, set the region and the moderators' toggle, and send a
  test post (the newest item from the poller's last read, pinging no
  one, one a category a minute). Moderators get the section read-only
  while the toggle is on, a 404 otherwise. A pause or a change reaches
  open pages over a live-updates topic, and the poller reads each
  post's subscription again just before sending it. Not tried live:
  no page uses the routes until C2b2.
- **The Lodestone section on the FFXIV page** (2026-12-13, C2b2 of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0030).
  `web/src/LodestoneSection.tsx`, below the follow-ups, kept live from
  the section's stream: each category's channel (text or announcement,
  one the admin can send in) and role, what the bot lacks there, why it
  was paused (saving resumes it), a test post, and the region and
  moderators' toggle. Moderators the admins allow see it read-only;
  others don't see it. Not tried live.
- **Lodestone maintenance events, the bot's side** (2026-12-13, C3a of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0031).
  Migration 15 adds the events setting (off; All Worlds ticked) and
  `news_events`. A maintenance post a server is sent becomes a Discord
  scheduled event when its kind is ticked (`maintenance.ts` reads it
  from the title), in `na` and `eu` only; a follow-up edits it, one a
  human deleted is never remade, and a refusal is logged without
  holding up the post. Admins set it through the section's events
  route; the page comes with C3b. Create Events joins the invite
  permissions. Not tried live.
- **Maintenance events on the FFXIV page** (2026-12-13, C3b of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md)). The Lodestone
  section's Maintenance events part: on or off, the kinds ticked, the
  server's data center, and why none may be made (a region without
  times, the bot without Create Events, Maintenance off); read-only for
  moderators the admins allow. Not tried live.
- **A Create event button on dated Lodestone announcements, the bot's
  side** (2026-12-13, C4a of [`plans/ffxiv-page.md`](plans/ffxiv-page.md)).
  Migration 16. In `na` and `eu`, a topic or notice that looks dated
  carries the button (on until an admin turns it off): a member with
  Create Events types the times in the post's own time zone, and the bot
  makes the event, links it and takes the button off. Routed by custom ID
  in `ffxiv/events/interactionCreate.ts`, so it answers after a restart.
  The page's switch comes with C4b. Not tried live.
- **The Create event button's switch on the FFXIV page** (2026-12-13,
  C4b of [`plans/ffxiv-page.md`](plans/ffxiv-page.md)). The Lodestone
  section's Event buttons on announcements part: on or off for admins,
  read-only for moderators the admins allow, saying when no post may
  get the button (a region whose titles the bot doesn't read, neither
  Topics nor Notices on). Not tried live.
- **Reading an announcement's times from its post** (2026-12-13, C5a of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0032 accepted).
  `ffxiv/lodestone/lodestoneFeed.ts` reads post bodies from Square
  Enix's own Atom feeds, without an XML parser, matched to the news by
  URL; `announcementTimes.ts` reads the one time, or the one range, an
  English body gives, each with a date, time and zone, and is unsure of
  anything else (several times, a time before its date, zones or a
  weekday that disagree, an unknown zone, another dated day). Of the 20
  NA and EU topics saved, it reads 5, the same in both regions; the rest
  keep their button. Tested against the fixtures, a new EU one among
  them. Nothing calls them yet: `auto` mode is C5b.
- **`auto` mode for dated Lodestone announcements, the bot's side**
  (2026-12-14, C5b of [`plans/ffxiv-page.md`](plans/ffxiv-page.md)).
  Migration 17. A server in `auto` (set through the announcements route
  until C5c's switch) gets its dated announcements' events made by the
  bot where the post states its times plainly, read from Square Enix's
  Atom feed once a read; the post then carries a link to the event,
  **Fix times** and **Remove event** for members with Manage Events
  (Discord's permission for changing an event someone else made).
  Anything short of that leaves the Create event button. The section's
  data counts the events made, corrected and removed over the last 90
  days. Not tried live.
- **Events deleted in Discord marked at once** (2026-12-14, after C5b of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0033 accepted).
  The bot requests the Guild Scheduled Events intent (not privileged),
  and an event it made from a Lodestone post that's deleted in Discord
  is marked dismissed as it goes: an `auto` one counts as removed at
  once, and a maintenance one is never made again. Not tried live.
- **The Lodestone sources' answers capped and read in linear time**
  (2026-12-14, the first follow-up decision 0036 lists). Both clients
  read their answer as it streams and refuse it past 1 MiB
  (`core/readCapped.ts`); the Atom feed reader scans with `indexOf`
  rather than lazy regular expressions, which took quadratic time on
  unclosed tags (a 1 MB hostile feed: minutes, the bot stalled; now about
  50 ms); the times reader is unsure of a text over 50,000 characters.
  0036's other follow-ups (redirects, a host allowlist, a cap on new
  items per read) are still open.
- **Automatic events from announcements on the FFXIV page** (2026-12-14,
  C5c of [`plans/ffxiv-page.md`](plans/ffxiv-page.md)). The Lodestone
  section's Events from announcements part offers Off, the Create event
  button, or Automatic, for admins, read-only for moderators the admins
  allow, and shows Automatic's recent events made, corrected and removed
  (those to come, or ended in the last 90 days). With it, Track C's steps are all done; its C-later
  remains. Not tried live.
- **PRs sized by what can ship** (2026-12-15, decision 0037).
  From the weekly status report for 2026-12-07 to 12-14: AGENTS.md
  sizes PRs by behaviour rather than by layer (at most about 600
  changed lines of production code; tests and docs not counted), asks for a Threat model before
  security-relevant code and limits with a Revisit when line in every
  record; the record template has both, and the reviewer checks them
  and names deep-read candidates. No runtime change.
- **The Lodestone sources' redirects refused** (2026-12-15, a follow-up
  decision 0036 lists). Both clients ask `fetch` not to follow a
  redirect (`redirect: 'manual'`) and refuse a 3xx like any other
  answer that isn't ok, naming the host it pointed to, so neither
  source can send the bot to another host, the VM's own included.
  Neither source redirects today (checked 2026-12-15, all five
  locales' news and NA's and EU's feeds), and Node 24 hands back the
  3xx itself under `manual` (checked against a local server). 0036's
  host allowlist and cap on new items per read are still open.
- **Lodestone links and images kept to the Lodestone's own hosts**
  (2026-12-15, a follow-up decision 0036 lists). A post whose link isn't
  an `https` URL on `finalfantasyxiv.com` or a subdomain (default port),
  written as the URL parser reads it back (so no tab, newline or
  backslash slips text past the check into an event's description), is
  left out, counted in the left-out warning apart from malformed ones;
  an image elsewhere is dropped, the post kept. A summary's `[` and
  backslashes are escaped, so no masked link renders (discord.js's
  `escapeMarkdown` missed a second link on a line, from review). Every
  live link and image (700) was on those hosts and canonical, and
  escaping changed none of the 200 live summaries (checked 2026-12-15).
  Posts recorded before this deploy aren't checked again when the
  Create event button reads them back. 0036's cap on new items per read
  is still open.
- **A cap on Lodestone news a day** (2026-12-15, the last follow-up
  decision 0036 lists). `recordLatestNews` counts at most
  `MAX_NEWS_PER_DAY` (20) posts a day as news in each category of a
  locale, oldest first, over a rolling day of what it has counted; the
  rest are recorded without posting, so they're never posted or made
  events, and a warning names how many. The busiest day seen was 5 in a
  category, and 3 in one read (about 140 lists of 20, C0's and
  2026-12-15's, no outage among them); 20, one whole list, rather than
  10 (from review), so a real burst in one read, such as an outage's
  "resolved" or a maintenance's extension, is never the post held. Per
  locale, not per server. This narrows 0036's events row rather than
  closing it: a source still could make up to 20 maintenance events a
  day in a server with events on, reaching Discord's 100 within days
  if their windows haven't ended. With it, the follow-ups 0036 lists
  are all done.
- **A development hostname** (2026-12-16, P0b of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038). `https://shrimp-dev.alexle.dev` shows a branch's
  dashboard through Cloudflare before it merges: a locally managed
  tunnel from the owner's machine to `vite preview` (the built site,
  `preview.allowedHosts` naming that hostname alone, `127.0.0.1:4173`,
  strict port), which passes the bot's paths to the local-dev bot. The
  paths are one list, `web/botPaths.ts`, for both Vite servers; it
  gained `/login`, `/auth/`, `/logout`, `/minecraft/`,
  `/pictures/generated/`, `/servers` and `/` alone (with a query), and a test checks
  it against `ROUTE_ACCESS`. Up only while testing, no Cloudflare
  Access (its Free plan asks for payment details). Setup in
  `ORACLE_CLOUD_DEPLOYMENT.md`, section 15, with `cloudflared` pinned
  in `mise.toml` for this project rather than installed for the whole
  Mac (the owner's ask, a follow-up PR), and `scripts/dev-hostname.sh`
  starting the bot, the preview and the tunnel in order, stopping the
  tunnel first (the owner's ask, another). Tried locally against a
  stub bot (the host check's 403, the proxied `Origin`, cookies and
  `CF-Connecting-IP`, a live stream unbuffered); the owner set the
  tunnel up and signed in through it on 2026-12-16, with no step
  asking for payment details. `vite preview` doesn't apply `_headers`.
- **The style system, its first half** (2026-12-16, P1a of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md)).
  `web/src/app.css` starts with custom properties: colours, each with a
  light and a dark value through `light-dark()`, spacing, type sizes and
  a radius; every rule in it uses them, the collections grid's and the
  automations' included. Base styles for the plain elements (buttons, a
  form's submit as its accent, inputs, selects, fieldsets, a form's
  labels one under the other) and four components in `web/src/ui.tsx`:
  `Button` (its `type` required, and a `danger` form), `Notice`
  (`saved`, `problem`, a paragraph or a section), `PageSection` (a
  region named by its `h2`) and `Field` (a label with its hint under
  it). Applied to the Settings and FFXIV pages and the shell's Reload,
  rendering the same elements, headings and live regions as before.
  Looked at with faked answers (no bot) in both colour schemes, wide and
  on a phone; the owner looked at it on the development hostname
  (2026-12-16).
- **The style system's shared layout pieces** (2026-12-16, P1b). The
  owner's aim: a consistent layout now, the look from a later redesign
  (Figma or other design files), so only `ui.tsx` writes layout class
  names. It gained `ButtonRow`, `FormOutcome` (a form's saved or
  problem notice, in a live region that stays mounted), `LoadProblem`
  (Try again, or a way out), `StatusLines` (once copied in the
  follow-ups and Lodestone sections), `PageHeader`, `Hint`,
  `ChoiceList`, `VisuallyHidden` and `ConnectionStatus`, and refs on
  `Button` and `Notice`. Applied to Settings, FFXIV and Automations,
  the Automations delete confirmation on the danger form. The
  Automations list keeps its own named styles (`automation-on` and the
  rest).
- **The style system on the collection pages** (2026-12-16, P1c):
  Collections, a collection (the members' summary and the grid) and the
  Catalog on the components, with `TableScroll` added; deleting a
  catalog, removing items and taking a member out confirm on the danger
  form. The grid keeps its named styles. With it, every `/app` page is
  on the style system.
- **The style system's CSS split by layer** (2026-12-16, after P1c, the
  owner's call): `web/src/app.css` imports `styles/tokens.css`,
  `base.css`, `components.css` and `pages.css` in cascade order, which
  Vite inlines into one file. The same 210 declarations as before,
  checked rule by rule; no declaration changed (two rules were split in
  two). Per-component files and CSS
  Modules weighed and left for the redesign (the plan's P1 entry).
- **The dashboard's home page in `/app`** (2026-12-17, P2 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038): `/app/` offers Login signed out, and signed in says
  who, with Log out (still a form post to the bot's `/logout`), and
  lists the servers with each page the user may open, from
  `GET /api/servers` (signed-in, its own session check, answers built
  field by field). The bare address redirects (302) to `/app/`: by a
  Cloudflare Redirect Rule the owner adds after the deploy
  (`ORACLE_CLOUD_DEPLOYMENT.md`, section 14), and by the bot's own
  `GET /`. Login, log-out and a signed-out page go to `/app/`. Hono's
  home page and `/servers` are gone, with no redirect from `/servers`;
  the message page stays for login's errors and the rate limits.
- **A server's reminders in `/app`** (2026-12-17, P3 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038): `/app/servers/<id>/reminders`, read-only and for the
  server's admins, shows what the bot's page did (the master toggle,
  each reminder's label, channel, interval, format, message and where it
  stands), from `GET /api/servers/<id>/reminders` (admin, answers built
  field by field, each state from `reminders/reminderState.ts` as the
  `/reminder status` embed's). Times are worded in the browser from the
  bot's clock, the exact time in the viewer's own zone as the tooltip.
  Hono's `/servers/<id>` is gone, with no redirect; the server list and
  the navigation link the new page.
- **My Minecraft accounts in `/app`** (2026-12-17, P4a of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038): `/app/servers/<id>/minecraft/accounts`, any member's,
  lists their own links with Unlink, each linked name's picture chosen
  by name, and Get a code, the code in its request's answer alone and
  held in the page's memory, so a reload doesn't show it again. From
  `GET /api/servers/<id>/minecraft/accounts` and its `code`, `unlink`
  and `picture` writes (any member, asked of Discord afresh, built field
  by field). Hono's page and its four routes are gone, with
  `shownCodes`; the in-game `!link` answer, the Minecraft page's tab, the
  server list and the navigation link the new page. The previews come
  with P4b.
- **My Minecraft accounts' picture previews** (2026-12-17, P4b of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038, item 6): each picture choice shows a preview again, the
  member's Discord picture, the generated picture and, once asked for,
  the skin's face, from addresses the bot works out. `_headers` allows
  Discord's CDN and mc-heads.net on that page alone, and `vite preview`
  now sends `_headers`' headers, so the development hostname runs each
  `/app` page under its policy.
- **A server's Minecraft servers in `/app`** (2026-12-17, P5 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038): `/app/servers/<id>/minecraft`, for the server's
  admins, shows what the bot's page did (each bridge's state as its
  helper last reported it, its channels, whether its chat goes into the
  game, who manages them, the count against the limit), from
  `GET /api/servers/<id>/minecraft` (admin, answers built field by
  field, no webhook, token or key). Its links to a bridge's settings,
  regenerate and remove pages and to adding one stay on the bot's pages
  until P6 to P9, which now link back to `/app`'s. Hono's page is gone,
  with no redirect; the server list and the navigation link the new
  page.
- **The dashboard's reads counted apart from its writes** (2026-12-17,
  a fix after P5): clicking through a server's `/app` pages twice in a
  minute turned the owner away with "Too many requests", as each page
  loads two to four reads against the account's 30 requests a minute.
  An account now gets 120 reads a minute, and 30 of what asks Discord
  afresh (writes, and the seven reads that fetch the member, marked
  `asksDiscord`), so that cap stays where decision 0034 put it; each
  visitor gets 240 requests (was 60), above one account's (decision
  0039).

- **Pairing a Minecraft server in `/app`** (2026-12-18, P6 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038, item 7): `/app/servers/<id>/minecraft/new`, for the
  server's admins, pairs as the bot's page did. `GET
  /api/servers/<id>/minecraft/new` gives the member's channels, asked of
  Discord (`asksDiscord`), and a one-time token; `POST` uses the token up
  before pairing and answers the helper's config, which the page holds
  in memory only and shows once. A refusal comes with a new token and
  the channels afresh, naming a channel by id alone, so the page names
  it only from the member's own choices. A send whose answer never came,
  or whose token was used, offers to load the form again rather than
  send it again. The Minecraft list links the new page; Hono's page and
  its two routes are gone, with no redirect.
- **A Minecraft server's settings in `/app`** (2026-12-18, P7 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038): `/app/servers/<id>/minecraft/bridges/<bridgeId>`, for
  the server's admins, changes what the bot's form did (name, prefix,
  colour, default picture, the kinds of post, the down mark) and says
  what the bot lacks to react and when Discord refused the emoji.
  `GET /api/servers/<id>/minecraft/bridges/<bridgeId>` gives them field
  by field (no webhook, token or key); `POST …/settings` checks them
  afresh with `checkSettingsChange`, answers every field refused, and
  queues them to a connected helper. The page stays on itself after a
  save, saying so, where the bot's form went back to the list. The bot's
  page at the old address keeps players' pictures and members' links
  until P8, linked from the new page and the Minecraft list; its
  settings form and POST route are gone, with no redirect.
- **A Minecraft server's players' pictures and members' links in
  `/app`** (2026-12-19, P8 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038): under the settings on
  `/app/servers/<id>/minecraft/bridges/<bridgeId>`, loaded on their own
  from `GET …/players`, which names each link's member through
  `core/memberNames.ts` (with their username, as only admins see it;
  one who left by the username Discord gives for their ID, as the
  collections page does; no user ID, decision 0021).
  `POST …/pictures` sets or removes a player's picture by the helper's
  rules and queues it to a connected helper; `POST …/links/remove`
  removes any member's link and tells the helper; both answer the
  players afresh. The bot's page at the old address and its two form
  routes are gone, with no redirect; the Minecraft list's two links to
  the bridge become one.
- **Regenerating a Minecraft server's config and removing one in
  `/app`** (2026-12-19, P9 of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038): `/app/servers/<id>/minecraft/bridges/<bridgeId>/regenerate`
  and `…/remove`, for the server's admins, each the confirmation of what
  it does. `GET /api/…/regenerate` gives the bridge's name and a
  one-time token, which `POST` uses up before regenerating, then answers
  the new config, shown once and held in the page's memory only, and any
  old webhook Discord kept; a refusal comes with a new token, its channel
  named from the bot's cache. `POST …/remove` removes it and answers what
  Discord kept; the page says it's removed rather than going back to the
  list, as the bot's page did. The bot's two pages and four form routes
  are gone, with no redirect; no page of the bot's is left but its
  message pages.
- **The dashboard's cleanup after its pages moved to `/app`**
  (2026-12-19, P10, the last of
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md),
  decision 0038): every page the dashboard shows is `/app`'s, and the bot
  keeps only its message page (login's errors, a 429 outside `/api/`).
  `pages.ts` is that page alone; the bot's Content-Security-Policy is one
  fixed policy allowing nothing (`default-src 'none'; form-action 'none';
  frame-ancestors 'none'`), with no per-route images; Hono's form CSRF
  check covers `/logout` alone, so the helper's routes refuse a non-JSON
  body with their own 415 rather than its 403; the `/servers/:guildId`
  guard is gone, so an old address there gets Hono's plain 404, signed in
  or not; the guards and the account's rate limits answer only in JSON;
  and `GET /api/servers/<id>` no longer sends `collectionSettings`.
  `formTokens.ts` stays, for the API's one-time tokens.
- **Client-side navigation in `/app`** (2026-12-20, from decision
  0039's options): a plain click on a link to one of `/app`'s pages
  swaps the page in place (`web/src/navigation.ts`, written by hand, no
  router library), so the server's navigation keeps the summary it
  loaded and one pass down a server's pages asks the bot about 11 times
  rather than 18; the bot's status check keeps its own 30 s pace instead
  of running again with each page. Back and Forward follow, focus moves
  to the new page's heading, and a new page starts at its top. Links
  with a modifier key, a target or outside `/app` (`/login`, `/logout`)
  are the browser's; once the bot reports another version, links load
  the site in full so the next page is the new site's. A collection's
  unsaved edits ask before an in-app move too (`useLeaveGuard`), as
  `beforeunload` does for closing the tab. No change on the bot. The
  navigation's summary (the server's name, the pages the viewer may
  open) now lasts across a server's pages, so a change to either shows
  at the next full load (decision 0039's trade-off); Back and Forward
  leave scrolling to the browser, which a page still loading may lose.
- **`__resetForTests` from `sqlite_master`** (2026-12-20, from the
  Later list, in the client-side navigation's PR at the owner's ask): it
  clears every table SQLite lists, leaving out SQLite's own `sqlite_`
  tables, in one transaction, instead of a hand-kept list, so a new
  table can't be missed and leak rows between tests (decision 0004).
- **A startup schema check** (2026-12-20, from the Later list, in the
  same PR at the owner's ask; decisions 0002 and 0003): once migrated,
  `core/database.ts` builds a new in-memory database by the same steps
  and compares `bot.db` with it, so there's no second copy of the schema
  to keep. A missing table or column, or an extra column NOT NULL without
  a default, makes the bot exit naming each, and the deploy's login check
  fail, instead of the first query failing later while the bot looks
  healthy. Types, defaults and column order aren't compared, as none
  makes a query fail.
- **Workflow fixes from a review of recent sessions** (2026-12-20, four
  PRs at the owner's ask, this the last). Claude Code's attribution
  turned off in `.claude/settings.json`, as sessions kept writing and
  deleting it; `scripts/pr-size.sh` counting a branch's production code
  as decision 0037 does, which the reviewer now uses; a test that the
  README's Project Structure names every file in `src/`, `test/` and
  `web/src/` (it found ten missing); and a `/start-task` skill putting
  AGENTS.md's steps for a task in order.
- **Decision 0040, the threat model of the Guild Scheduled Events
  intent** (2026-12-22, #251, from the weekly status report): a companion
  to 0033, which had none.
- **Create event asks Discord, not the cache** (2026-12-22, the fix 0040
  picked): since 0033, the button's check that a post's event still
  exists read discord.js's cache, so a deletion the gateway missed would
  leave a dead link, and the event never counted as removed, until a
  restart. It now forces the fetch: the button waits up to 1.5 s, inside
  Discord's 3 s, then gives the link as before; the form, deferred,
  waits for Discord's answer. Not seen live.
- **`/recruit config` removed** (2026-12-20, F2 of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md), decision 0030). Trial
  member follow-ups are set up and resumed on the dashboard's FFXIV page
  only; the rest of `/recruit` stays. The hints about follow-ups not set
  up or paused, `add`'s `days` description and the section's intro name
  only the page, so `/recruit` is re-registered and the site published.
  A bot without a dashboard configured can't set up follow-ups now, as
  0030's Consequences accept. `config`'s tests went with it (its rules
  are the page's, tested in `followUpSettings.test.ts` and
  `ffxivApi.test.ts`). Not tried live.
- **Trial members listed on the FFXIV page** (2026-12-22, F3a of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md#trial-members-on-the-page-f3),
  the owner's ask). The page's **Trial members** section, for its
  moderators, lists the open entries as `/recruit list` does: when each
  follow-up is due, overdue or posted, who added them (named through
  `core/memberNames.ts`) and when, and the note.
  `GET /api/servers/<id>/ffxiv/trial-members` and its `/events` stream
  (decision 0020): every write in `ffxiv/recruit/storage.ts` that changes
  the open list tells `recruitsTopic`, so `/recruit`, a follow-up posted
  or another moderator shows without a reload. Not tried live.
- **The FFXIV page's sections collapse by their headings** (2026-12-22,
  the owner's ask). `PageSection` takes `collapsible`: its `h2` holds a
  button (`aria-expanded`, `aria-controls`) that hides and shows the
  rest, open when the page loads, not remembered across loads. A button
  in the heading rather than `<details>`, whose `<summary>` stops a
  heading being one for some screen readers. What's hidden stays
  mounted, so the trial members' and Lodestone's streams keep running
  and a half-filled form keeps its values. Only the FFXIV page asks for
  it; other pages are a Later item. Not tried in a real browser beyond
  jsdom.
- **PRs labelled, as quick-start-repo labels them** (2026-12-22, the
  owner's asks; decision 0041). `.github/workflows/pr-title.yml`,
  copied from the template (quick-start-repo #7), checks a PR title's
  Conventional Commits type and labels the PR by it (`enhancement`,
  `bug`, `documentation`, `dependencies`, `ci`, `breaking`); agents add
  `documentation` to a PR that also changes the instructions, a record
  or a plan, and `accessibility` to one that changes keyboard or
  assistive-technology use (AGENTS.md, Workflow, from #255). `deep-read`
  and the triage labels stay the owner's. Neither job is required. Not
  yet run on this repository.
- **A trial member added from the FFXIV page** (2026-12-23, F3b of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md#trial-members-on-the-page-f3)).
  The **Trial members** section has a form that adds one as `/recruit add`
  does: name, note, and days until the follow-up, the server's when left
  empty. `POST /api/servers/<id>/ffxiv/trial-members` (moderator) asks
  Discord afresh, then follows the command's rules, moved into
  `addTrialMember` (`ffxiv/recruit/trialMembers.ts`) so both call one
  copy: a name, room under the 100 cap, none open of that name in any
  capitals. The list's answer gains the server's days and the form's
  limits, and saving the follow-ups' days tells the list's topic, so the
  form's default stays right. Not tried live.
- **A trial member's edit, snooze, resolve and remove on the FFXIV page**
  (2026-12-23, F3c of
  [`plans/ffxiv-page.md`](plans/ffxiv-page.md#trial-members-on-the-page-f3)).
  Each row of the **Trial members** section has a Manage button that
  opens the entry's actions below the list: edit its name, note and days
  after they were added (empty keeps the date), snooze it for days from
  now, resolve it as promoted or left, or remove it after a
  confirmation. `POST /api/servers/<id>/ffxiv/trial-members/<entry id>`
  and its `/snooze`, `/resolve` and `/remove` (moderator) name the entry
  by id, ask Discord afresh, and refuse one not open in that server
  (409 `gone`); the rules moved into `ffxiv/recruit/trialMembers.ts`,
  which `/recruit edit` and `snooze` now call, so a rename's clash check
  and the days counted from when they were added have one copy. Not
  tried live. Plan F3 is complete.
- **Fix times and Remove event ask Discord, not the cache** (2026-12-23,
  task 1.1 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  #252 made the Create event button force its fetch, but an `auto`
  event's Fix times submit, Remove event and its confirmation still read
  discord.js's cache, so an event deleted while the gateway missed it
  still opened Remove's confirmation, and wasn't counted removed or
  given back its Create event button until the change itself failed.
  The three now share the button's check (`askEventExists`), with no
  wait, as each has deferred. Not seen live.
- **Live streams' openings left out of the 120 reads** (2026-12-23,
  task 1.2 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md),
  decision 0042). Decision 0039 said opening the automations' or the
  Lodestone section's stream counts towards an account's 30 a minute and
  not its 120, but the code left only a collection's out of the 120, so
  each of their reconnects spent a read. The stream routes are now named
  one by one (`STREAM_ROUTES` in `dashboard/app.ts`, typed against
  `ROUTE_ACCESS`, with a test that it lists every `GET …/events` route),
  and none counts towards the 120. The trial members' stream, which came
  after 0039, counts towards neither budget, as a collection's does
  (the owner's call and Why; decision 0042). Not tried
  live.
- **Leaving a server deletes its reminders, `/recruit` and Lodestone
  data** (2026-12-24, task 1.3 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md),
  the owner's call). Settings, collections, automations and Minecraft
  already deleted a server's rows on `GuildDelete`; the reminders
  tables, `recruits` and `recruit_settings`, and the four per-server
  `news_*` tables kept them for good, members' and characters' names
  included. `reminders/events/guildDelete.ts` and
  `ffxiv/events/guildDelete.ts` now delete them, each area in one
  transaction, and tell an open FFXIV page. A new test fills a row in
  every table with a `guild_id`, runs every area's handler as the bot
  loads them, and fails on any row left, so a table with a `guild_id`
  added later can't be forgotten (tables keyed by a parent's id aren't
  covered). Personal DM reminders stay. A send under way as the bot
  leaves may still record its delivery, which the 90-day pruning drops.
  Not tried live.
- **An index for the follow-ups' due query** (2026-12-24, task 1.4 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  `getDueRecruits` runs every minute, and `recruits` keeps resolved
  entries for good, so SQLite scanned every entry and sorted the due
  ones each time. Migration 18 (additive) adds `recruits_due`, a partial
  index on `(due_at, id)` over pending entries, which the query now
  searches in due order; a test reads the plan SQLite chooses for the
  query as `getDueRecruits` writes it. No behaviour change.
- **`/app` checks streamed data, and one broken page doesn't blank the
  site** (2026-12-24, task 1.5 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  `openLiveData` passed the stream's and the poll's JSON to the page
  unchecked, and nothing caught a render error, so a bot deployed with
  another shape blanked the whole site. Now it takes each page's guard
  (`isPage`, `isLodestoneSection`, and new `isTrialMembers` and
  `isViewerPage`), and data that fails it stops the page as `outdated`:
  nothing more is fetched, since every retry would fetch the same, and
  the page asks for a reload (a button where it has nothing to show; a
  page keeps what it showed, a section gives way to the line). A page that throws
  anyway shows a problem with an `h1` and Try again (a reload) in its
  place, the server's navigation and the bot's status kept, taking the
  focus if the page took it (`PageErrorBoundary`; `LoadProblem` gained an
  optional heading). Not tried against a live deploy.
- **Small fixes from the refactor review** (2026-12-24, task 1.6 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  `/recruit edit`, `snooze`, `resolve` and `remove` always answer, saying
  the entry is no longer open when it was closed before the change was
  written; `resolve` and `remove` go through `trialMembers.ts`, so the
  command and the FFXIV page apply one set of rules. The follow-ups and
  notices-channel forms are off while they save. Lodestone's fieldsets
  are named by their legend alone, not twice. A failed command's log
  names it, its subcommand and the server. Hono 4.13.21 to 4.13.28
  (Dependabot's #258), whose fix cancels a streaming `GET`'s body when
  answering `HEAD`: on 4.13.21, four `HEAD` requests filled an account's
  live streams, so its pages were refused one (a test now). Six `/app` tests
  that checked focus the moment a message appeared, before the effect
  moving it there ran, wait for it. Not tried live.
- **One module for the bot's Discord events from posts** (2026-12-24,
  task 2.1 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  The Create event button, `auto` mode and maintenance events each
  repeated Discord's limits, the event's options and the "make, record,
  log one made but not recorded" step; `lodestone/postEvent.ts` holds
  them once (`postEventOptions`, `createPostEvent`, which says whether
  it recorded, as only `auto` mode acts on it). `eventLink` is shared
  from `newsEmbed.ts`, and `discordRefusalCode` (`core/discord.ts`)
  replaces 11 `isRefusedByDiscord(error) && error.code === …` checks,
  `minecraft/downMark.ts`'s among them. No behaviour change: the
  existing tests pass, two of them only importing a type from its new
  place; a new one checks `auto` mode keeps the post's button for an
  event made but not recorded.
- **Ping roles and channel choices shared, not imported across features**
  (2026-12-25, task 2.2 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  Lodestone's settings imported `canPing` from the follow-ups'; both now
  take it, `pingRoleRefusal` (the role check each copied) and
  `pingableRoles` from `core/postChannels.ts`, with `choosableChannels`
  (the channels a member may pick, of the types a feature takes), which
  the notices channel's, follow-ups' and Lodestone's lists are built on,
  and `channelChoices` takes the types too.
  `isFollowUpDays` (`recruit/storage.ts`, beside its limits) replaces the
  follow-ups' and `trialMembers.ts`'s copies. No behaviour change: the
  existing tests pass unchanged.
- **One capped fetch for outside sources** (2026-12-25, task 2.3 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  Lodestone News and the Square Enix feeds each repeated decision 0036's
  steps: the timeout, refusing redirects, cancelling an answer that isn't
  ok, the size cap and the failure's wording. They are one
  `fetchCapped` in `core/readCapped.ts`, for any outside source; each source wraps its `FetchFailedError` in its own,
  so the logged lines are the same. No behaviour change: the existing
  tests pass unchanged.
- **Lodestone's routes in their own file, and dead code** (2026-12-25,
  task 2.4 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  `registerLodestoneRoutes` moved to `dashboard/lodestoneRoutes.ts`, its
  five admin writes one `lodestoneWrite` (read the body, ask Discord
  afresh for the admin, apply, answer with the section) as the trial
  members' `rowAction` is. `setNewsLocale`, which only tests called, is
  gone: they call `setNewsGeneral` with the toggle off, as it was at
  each call, and expect what they did. Seven exports nothing imported
  are private. No behaviour change.
- **One `RouteDeps` and one fresh check for the dashboard's route files**
  (2026-12-25, task 2.5 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  The Automations and FFXIV routes' options share one `RouteDeps`
  (`dashboard/routeGuards.ts`), `switchLimit` now `settingsLimit` as
  everywhere else. `afresh(deps, c, right, { member })` is decision
  0012's check where it answers a 404: both `adminAfresh`es, the notices
  channel's, the follow-ups' and the trial members'. Collections'
  `refusedAfresh` (403 `timed-out`), pairing's `memberIn` and the
  checks that need no server keep theirs, their answers being different.
  `jsonLimit(bytes)` replaces nine copies of the 413 body limit, and
  `idParam` two id readers; `/recruit`'s keeps its own rule. No
  behaviour change.
- **`dashboard/app.ts` split by area, the settings first** (2026-12-25,
  task 2.6a of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  The server settings page's routes (roles, command access, the notices
  channel) moved word for word into `dashboard/settingsRoutes.ts`, as
  the Automations' did; `app.ts` builds one `routeDeps` for the
  settings', Automations' and FFXIV routes. No behaviour change.
- **`dashboard/app.ts` split by area: My Minecraft accounts** (2026-12-25,
  task 2.6b of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  A member's own Minecraft accounts' routes (decision 0014's member
  tier) moved word for word into `dashboard/minecraftAccountsRoutes.ts`,
  with the helpers only they use. No behaviour change.
- **`dashboard/app.ts` split by area: the Minecraft servers, first part**
  (2026-12-25, task 2.6c of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  The bridge list, each one's settings, players' pictures and members'
  links moved word for word into `dashboard/minecraftRoutes.ts`;
  `bridgeIn`, a lookup with no closure, is exported from it for the
  pairing, regenerate and remove routes still in `app.ts` until 2.6d.
  The dashboard tests share `test/dashboard/fixtures.ts` (`auth`, `NOW`,
  `signedIn`, nine copies before), and the bridges' tests moved out of
  `servers.test.ts` into `minecraftBridges.test.ts`, the same 130 tests
  between them. No behaviour change.
- **`dashboard/app.ts` split by area: the Minecraft servers, second part**
  (2026-12-25, task 2.6d of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  Pairing a Minecraft server, regenerating its config and removing it
  moved word for word into `dashboard/minecraftRoutes.ts`, which now
  holds every route of the admins' Minecraft pages; `bridgeIn` is its
  own again. Their tests moved from `servers.test.ts` into
  `minecraftPairing.test.ts`, the same tests byte for byte. No behaviour
  change.
- **`dashboard/app.ts` split by area: the collections** (2026-12-26,
  task 2.6e of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md),
  the last of 2.6). The collections' routes (their pages and live updates,
  entries, joining, a moderator's Save and removal, the catalog, items,
  import and export) moved word for word into
  `dashboard/collectionsRoutes.ts` with the helpers they share
  (`buildPage`, `refusedAfresh`, `storageRefusal`, the shared page reads)
  and their body limits. Over 2.6, `app.ts` went from 1845 lines to 643
  (1150 before this one): the
  options, middleware, guards, sign-in, the server list, reminders and
  `ROUTE_ACCESS`. No behaviour change.
- **`ffxiv/lodestone/eventButton.ts` split by button** (2026-12-26, task
  2.7 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  The Create event button (C4) is `createEventButton.ts`, Fix times and
  Remove event (C5b) `autoEventButtons.ts`, and what both use (the form,
  reading it, asking Discord whether the event is still there)
  `eventForm.ts`, moved word for word; the tests split the same way. No
  behaviour change.
- **`/app`'s pages share one load hook, one failure notice and one text
  for request problems** (2026-12-26, task 2.8 of
  [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md)).
  `useBotLoad` replaces 12 pages' copies of the same effect (a stale
  flag, Try again's counter), `LoadFailure` six copies of the problem
  block's way out, and `requestProblemText` 11 copies of the three
  shared sentences. The tests share `json` and `answering`
  (`web/test/fakeBot.ts`). No behaviour change: every text a user reads
  is the same.
- **Try again on the settings sections** (2026-12-26). The FFXIV page's
  trial member follow-ups and Server settings' notices channel showed a
  failed load as a plain notice with no way to load again but reloading
  the page, which the owner found trying #279 with the bot stopped. They
  now show the pages' own `LoadFailure`: Try again, or the dashboard when
  signed out. Not found offers Try again too in a section: its page loaded
  with the same rights a moment before, so it's likelier Discord not
  answering, as the sections' texts say.
- **File comments, then the reviewer on the open PR** (2026-12-26, the
  owner's ask; decision 0043). Once a PR is open, the agent posts
  a comment on each changed file (what changed and why), then the
  `reviewer` reviews the open PR, checking the comments against the code
  and replying on GitHub only to one that misstates it; its report still
  comes back to the agent, and its findings, with what was done about
  each, go in the PR body's Review section. #280 was the first PR done
  this way.
  quick-start-repo has the same (its #8, decision 0009).
- **The reviewer's model by risk** (2026-12-27, the owner's ask;
  decision 0045). The `reviewer` runs on Sonnet, and on Opus
  for a deep-read candidate (a threat model, over 600 lines, the
  scheduler, startup or shutdown, the database, the deploy path,
  `ROUTE_ACCESS`); one a Sonnet review flags unexpectedly is reviewed
  again on Opus. It skips `scripts/check.sh` on a Markdown-only diff
  other than `README.md` once CI has passed, and the PR body's Review
  section names the model. Decision 0044 sets out an agents' GitHub account that can't merge, for the owner to
  set up.
- **The agents' machine account, first part** (2026-12-28; decisions
  0044 and 0046). The owner made `AlexLe08-dev`, a collaborator with
  Write on this repository and quick-start-repo, with a classic
  `public_repo` token in `GH_TOKEN` (a fine-grained one can't reach a
  repository it only collaborates on), and ran `gh auth setup-git`.
  `.github/CODEOWNERS` names the owner, so the ruleset's required
  code-owner review counts only the owner's approval; AGENTS.md says
  agents work as the machine account. This PR is the first it opened.
  On 2026-12-28 the owner set the ruleset (0044's step 4: one approval,
  code owners, approval of the most recent push, Repository admin
  bypassing for pull requests only), and also turned on "Dismiss stale
  pull request approvals when new commits are pushed", which 0044
  didn't name. Step 5 followed the same day (next entry).
- **Agents as a Standard macOS user, the attended half of Next up 8**
  (2026-12-28; decision 0047). The owner set up `agents-home`
  (0044's step 5) with its own clones in `/Users/agents-home/code`, not
  the shared drive, since a checkout both users write would let an agent
  leave a hook or script the owner runs as themselves: the drive's
  "Ignore ownership" off, "Development Projects" and the owner's home
  `700`; the shell from the owner's dotfiles (`bootstrap.sh`), with
  `GH_TOKEN`, a `claude setup-token` token and auto-update off in
  `~/.zprofile.local`, and the machine account's identity in
  `~/.gitconfig.local`. As that user, `gh api user` is `AlexLe08-dev`,
  `env -u GH_TOKEN gh api user` fails and the keychain has no github.com
  entry. `docs/AGENT_USER_SETUP.md` holds this repository's part and
  links to the dotfiles' `SETUP.md` (a Phase 13 the owner is adding) for the
  machine's; AGENTS.md says `dev-hostname.sh` is the owner's and the dev
  bot runs from one user at a time. The review found the drive's seven
  other top-level folders owned by `agents-home`'s uid (501, likely the
  owner's on an earlier Mac), open to it; the owner gave them back the
  same day. Of the volume's six hidden metadata items (uid 99, macOS's
  unknown owner, so `agents-home` could `chmod` them), all are
  given back (root's or the owner's); nothing on the drive is
  `agents-home`'s.
  `sudo`'s `use_pty`, already on, is set in `/etc/sudoers.d/use_pty`.
- **Remote Control of the agents' sessions** (2026-12-30; decision
  0049). The owner tried it before the record was written: one desktop
  sign-in gave `agents-home` a login keychain, `claude auth login` a
  full claude.ai login, and the `setup-token` token was commented out.
  Sessions connect to Remote Control, show beside the owner's in the
  Claude mobile app, and push a permission prompt to the phone once
  `inputNeededNotifEnabled` is set (the dotfiles' #17; #18 documents the
  login). Found on the way: the `claude daemon` keeps the environment it
  started with, so the login reached parked sessions only after a
  restart; after every restart the owner unlocks that keychain once;
  and the login brought the owner's claude.ai connectors (Gmail, Drive,
  Vercel, GitHub's merge) into agent sessions, now off for both users
  in root-owned managed settings (`disableClaudeAiConnectors`).
  "Require trusted devices" is on. `docs/AGENT_USER_SETUP.md` has the
  new login and checks.

## Next up

Feature work, in this order unless the owner says otherwise. Schema
changes are cheapest now, while the bot is pre-release (decision 0003).

Items 1 to 4 are designed in
[`plans/minecraft-ff14-features.md`](plans/minecraft-ff14-features.md),
which has their PR order (its "Suggested pull request order"), the inputs
to ask the owner for, and which facts are still unverified. The owner put
them ahead of items 5 and 6.

1. **Minecraft bridge, what's left** ([Track A](plans/minecraft-ff14-features.md#track-a-minecraft-bridge)).
   The first version, crash reports and player avatars are done and tested
   end to end (Done above). Left: Discord to Minecraft chat, designed in
   [A8](plans/minecraft-ff14-features.md#discord-to-minecraft-chat-a8)
   with decisions 0006 and 0007. It goes through the bot and is set up in
   the dashboard, and players in the Discord server choose their picture
   there (or with `/minecraft link` and `/minecraft avatar`) after linking their account by a
   code typed in game. That replaces choosing in game (`!avatar`), the
   owner's call (2026-11-21). Its helper-side parts A8a to A8c (the RCON
   client, the `tellraw` builder and `server.properties` reader, and the
   `!link` line) are done; the rest follows item 2.
2. **Dashboard foundation, then two-way Minecraft chat**
   ([Track D](plans/minecraft-ff14-features.md#track-d-web-dashboard)
   D0 and D1, moved up by the owner on 2026-11-22, with the rest of the
   Minecraft work, ahead of the collection tracker). The hostname and
   HTTPS, Discord login, and a read-only reminders page. D0 is done:
   decisions 0008 and 0009 (Done above). The domain is on Cloudflare and
   the tunnel exists (2026-11-23, asking for no payment method). D1 is
   done (Done above): the web server through the tunnel, login with
   Discord, the server list guarded per server, the read-only reminders
   page and rate limits, all tried on the live dashboard. Left: A8e to
   A8i, two-way chat, linking and pictures. A8d (the bot's storage,
   sealing, endpoint, pairing and dropping the links of members who
   left) is done (Done above); the relay (A8e) is under way: the bot
   reads bridge chat channels, announces the relay and catches up after
   a restart, the helper puts chat into the game, and it keeps the
   bridge's settings (Done above): A8e is done. A8f is under way: who
   reaches a server's Minecraft pages, a list of its bridges, adding
   one, who may manage them, regenerating and removing one, its
   settings, pictures for particular players, members' links on a
   bridge's page, the bot taking `!link` reports, the helper sending
   them, My Minecraft accounts, choosing a linked name's picture
   there, sending linked players' pictures to the helper, and
   `/minecraft link` and `/minecraft avatar` (Done above): A8f is done.
   A8g, the setup guide for two-way chat, A8h, the owner's
   end-to-end test, and A8i, `npm run mcbridge -- init`, are done (Done
   above), and so are the test's follow-ups. Next, the owner's picks of
   2026-12-02, in this order: deaths and advancements, `/say` and `/me`,
   and a switch per kind of post in a bridge's dashboard settings (Done
   above); then the helper reporting its server's state to the bot
   (decision 0015): the bot's route and store, and the helper's
   reports, the state on the dashboard's Minecraft page, the ⛔ on chat
   sent while the server is down, and its explanation once per outage
   (decision 0016), are done (Done above). Decision 0018 marks chat in
   the two cases 0016's Consequences left silent, the helper away and
   RCON failing with the server up: both done (Done above). Track A's
   two-way chat has nothing left in Next up. Next for the dashboard, at
   the owner's ask of 2026-12-07 and before the collections' moderator
   actions (B8, item 3, with decision 0024):
   [D2a](plans/minecraft-ff14-features.md#d2a-server-settings), a
   server settings page every feature reads (decision 0025):
   admin and moderator roles, a notices channel, and which roles can't
   use the admin commands yet. The roles on the bot (D2a-2), the
   settings' routes (D2a-3a), the settings page (D2a-3b) and the sidebar
   (D2a-3c), `/collectionadmin`'s tiers (D2a-4a) and command access on
   the settings page (D2a-4b) are done (Done above), which finishes
   D2a. The notices channel's setting moved to B8, which first uses it.
3. **Collection tracker (`/collection`, `/collectionadmin`)**
   ([Track B](plans/minecraft-ff14-features.md#track-b-collection-tracker)).
   Per-server collections (FF14 mounts first), the catalog imported
   once from the group's spreadsheet; members tick their own items.
   B2 to B5 (storage, `/collection`, `/collectionadmin` and its export)
   are done (Done above), and so is B6, the dashboard's collections
   page, planned with the owner on 2026-12-04
   ([B6](plans/minecraft-ff14-features.md#b6-the-dashboards-collections-page);
   decisions 0019 to 0021): B6a to B6f (Done above), B6f in one PR at
   the owner's call of 2026-12-07, and B7, a moderator's change pinging
   the member (Done above). Left: trying the page live (its Done entry
   lists what wasn't), then
   [B8](plans/minecraft-ff14-features.md#b8-moderators-actions-on-the-dashboard),
   moderators' actions on the dashboard (the owner's ask of 2026-12-07,
   after D2a's server settings page (item 2) and ahead of the rest of
   Track D's D2; decision 0024, accepted 2026-12-07): editing a member's entries
   with a Save that pings them once in the server's notices channel
   (B8b, choosing that channel on the settings page, B8c, the Save's
   route and the page's edit mode, and B8d, taking a member out, are
   done, Done above, and tried live), and the catalog's actions for
   admins on a Catalog page of their own, planned with the owner on
   2026-12-08: B8e (creating, renaming and deleting a collection), B8f
   (adding, editing and removing items, several at once) and B8g
   (importing a CSV, and the export without member IDs), all done
   (Done above). Left: trying B8d's Take out of a member who has left
   the server live, and the catalog's actions on the live dashboard.
4. **Role check-in, join roles and member automations**, moved ahead of
   Track C by the owner (2026-12-10), with the Server Members Intent
   switched on for both applications. Planned in
   [`plans/role-automations.md`](plans/role-automations.md): a general
   automations feature like MEE6's (triggers, conditions, steps with
   waits; the owner's long-term choice), built first for member
   triggers (joins, gains or loses a role), with Track E's
   [E2](plans/minecraft-ff14-features.md#e-role-check-in-after-choosing-a-role)
   as a template on a dashboard page instead of `/rolecheck`. Its PR
   order is R0 to R6; command, button and message triggers come after.
   R0 (decisions 0027 and 0028, #169), R1, the intent, R2, the spec
   and storage, R3a, member events, R3b, the runner, and R4, the API
   (Done above), are done, with R5a and R5b, the page: the role check-in is usable as
   a template, and R6, role steps: join roles are usable (Done above).
   Command triggers were dropped from it (the owner, 2026-12-11):
   automations are set and edited only on the dashboard, and a slash
   command builder that could extend them later is a feature of its
   own, past this one's scope. Left: trying R6 live (a join role after
   screening, a chain with the bot-caused box on and off, a role above
   the bot pausing).
   Then **Lodestone news and scheduled events**
   ([Track C](plans/minecraft-ff14-features.md#track-c-lodestone-news-and-scheduled-events)).
   Planned in [`plans/ffxiv-page.md`](plans/ffxiv-page.md) (the owner's
   calls, 2026-12-11): an FFXIV page in `/app` houses the FFXIV
   features, Lodestone among them, set up on the dashboard only (no
   `/lodestone` command), and the page takes over `/recruit config`.
   Lodestone is its own feature, its poller telling new posts to an
   in-process event that a `lodestone_posted` automation trigger can
   listen to later (path 3: the automations are built around members, so
   routing news through them now would mean reworking their runs). `/recruit` stays its own
   feature, not an automation template: trial members may not be in the
   Discord server (Discord is optional, the owner's rule). F0, its
   decision record (0030), is accepted; the page is named FFXIV. F0b,
   `/recruit` by the moderator tier, is done (Done above). F1, the page
   and the follow-ups section, goes in three PRs: F1a, the bot's routes,
   and F1b, the page in `/app`, are done (Done above), and so is F1c,
   `/servers` listing moderators' servers and linking every page (the
   owner, 2026-12-12), and F1d, the commands' hints linking the page.
   F2, `/recruit config` removed, is done (Done above). F3, the
   page listing the trial members and doing what `/recruit`'s
   subcommands do (the owner's ask, 2026-12-22): F3a, the list, is done
   (Done above), and so are F3b, adding one, and F3c, a row's edit,
   snooze, resolve and remove (Done above). C0, verifying
   the Lodestone sources, is done (Done above), with the owner's calls on it: automatic maintenance events
   for `na` and `eu` only, a post the API misses accepted, "via
   Lodestone News" in each embed, one request per locale every 10
   minutes. C1, the source client, C2, the poller with its tables
   and posts, C2b, the Lodestone section's routes and its place on
   the FFXIV page, and C3a, maintenance events' bot side, are done (Done
   above), and so are C3b, the events setting on the page, and C4, the
   Create event button and its switch. Next for Lodestone: the owner
   tries events and the button live on the dev server (the plan's C3
   entry lists what's unverified), and Automatic once a server has it
   on. C5, `auto` mode, is done in three parts (C5a, C5b and C5c, Done
   above), and with it Track C's steps. The owner saw posts arrive
   live (2026-12-15); events, the button and Automatic are still to
   try. Decision 0036's follow-ups are done (redirects refused, links
   kept to the Lodestone's hosts, a cap on news a day; Done above), so
   Track C's C-later is what's left for Lodestone.
5. **File or audio attachments on reminders** (bundled sounds or user
   uploads). Open questions first: where uploads live (the VM's disk, or
   Discord's own CDN by re-posting the attachment URL, which expires),
   size limits, and the free tier. Likely a design note or decision record
   before code.
6. **Rework `/remindme`** (brainstorm in its own session first). One
   command does everything through optional options: view (no options),
   update (`enabled`, `interval`, `message`, `embed`), snooze, and `reset`,
   with rules about which combine. Options to weigh include subcommands
   like `/reminder`'s, or a wider rework. A known bug to fix on the way:
   the update reply repeats the whole message, so one near the 2000
   character limit pushes the reply past Discord's 2000, and the user sees
   an error although the settings were saved. Command names and options
   are what users depend on, so a new shape is cheapest now, while the bot
   is pre-release.
7. **Refactor after the FFXIV page and the move to `/app`** (the owner's
   ask, 2026-12-23), planned in
   [`plans/refactor-after-ffxiv-page.md`](plans/refactor-after-ffxiv-page.md):
   six fixes the review found (part 1), then eleven refactors with no
   behaviour change (part 2) in fifteen PRs, one per task but five
   for splitting `dashboard/app.ts`. The owner's four calls
   (2026-12-23) are at the top of the plan.
   Done up to task 2.8 (#279) and its fix (#280); left: 2.9
   (`useLiveData`, the pickers and confirmations), 2.10 (split
   `LodestoneSection`) and 2.11 (`core/time.ts`, dead exports). The last
   one adds the series' Done entry and removes this item.
8. **Agents in two modes** (the owner's ask, 2026-12-27). The attended
   half, a separate macOS user, is done (decision 0047, Done), with
   Remote Control of its sessions from the owner's phone (decision
   0049, Done). The cloud half, on hold until agents need to run with
   the Mac off (0049), is decided in
   [decision 0048](decisions/0048-unattended-agents-in-cloud-sessions-on-the-machine-account.md):
   cloud sessions acting as the machine account through `/web-setup`
   from `agents-home` (never the owner's login or the Claude GitHub App,
   whose identity bypasses the ruleset), started by the owner's prompt,
   with a dev container as the fallback (accepted 2026-12-29). Left: the
   steps below, then the same records and guide
   for quick-start-repo (the agents' user already has its clone).
   Checked on 2026-12-27 in a Docker copy of the cloud image (Ubuntu
   24.04, x86_64, fresh clone, no `.env`): `npm ci` and
   `scripts/check.sh` pass on Node 24. Still to do for the cloud:
   - Node 22 is its default and `npm ci` doesn't refuse it, so a
     `SessionStart` hook, only when `CLAUDE_CODE_REMOTE=true`, puts
     `/opt/node24/bin` first through `CLAUDE_ENV_FILE`, then installs.
   - `gh pr` and `gh issue` get 403 there (GraphQL is blocked): a cloud
     section in AGENTS.md gives their REST (`gh api`) equivalents and
     skips worktrees, cleanup and the dev bot.
   - Cloud commits get a `Claude-Session:` trailer unless a settings
     file the session reads sets `attribution.sessionUrl` to `false`,
     which `.claude/settings.json` already does. Only if the trailer
     still shows does the owner switch the squash commit default
     (`COMMIT_MESSAGES`) to the PR title and description.
   - One read-only cloud session confirms the setup's time, that its
     PRs and comments show as `AlexLe08-dev`, the trailer, and
     `/web-setup` from `agents-home` (whose Claude login is a full
     claude.ai one since 0049).

## Later (candidates, unordered)

- **Collapsible sections on the other `/app` pages** (the owner's ask,
  2026-12-22, for a session of its own after the FFXIV page's, Done
  above): `<PageSection collapsible>` where a page has several
  independent sections. Likely: the server settings page (notices
  channel, command access), My Minecraft accounts (linked accounts,
  pictures, linking one), a bridge's settings (pictures for players,
  linked players) and the catalog page (name, items, spreadsheet,
  delete). Likely not: a page whose one section is its content (the
  servers list, pairing, a collection's items, new collection), and
  pages with a section per item (each reminder, each Minecraft server),
  where collapsing is a different feature. Decide with the owner whether
  the open or closed state is remembered (`localStorage`, per section):
  once a section can start closed, a live change inside it (a Lodestone
  category paused, a follow-up posted) needs a sign on its heading, as
  its `aria-live` text isn't announced while hidden (from review).

- **Some of `/collectionadmin` dashboard-only** (the owner, 2026-12-12),
  as 0030 does for `/recruit config`: which subcommands move to the
  collections page and which stay in Discord is to be worked out with
  the owner first, likely with a record.

- Once the bot has the Server Members intent (decision 0027), a member
  update drops that member's cached dashboard access answer, so a
  demoted moderator loses access at once rather than within decision
  0012's 30 s (from reviewing 0027's consequences, 2026-12-10).
- Telling members of the other moderator actions that change their
  data, which decision 0023 leaves out: `/collectionadmin item remove`
  (every member's entry for an item), `/collectionadmin delete` (a
  collection with everyone's entries), and a bridge's managers removing
  a member's Minecraft link on the dashboard. Each affects many members
  at once or isn't a collection's, so each needs its own answer: a
  notice per member, one notice naming them, or none (noticed
  2026-12-06, from the owner's Why for 0023).

New tooling waits for a real bug or real friction (CLAUDE.md), and a
runtime dependency is the owner's decision.

- The `/app` site keeping the last data it loaded, for its tab only,
  and showing it read-only, marked "as of 14:02, the bot isn't
  reachable", while the bot is down, cleared on log-out (decision 0019's
  Consequences: the site loads without the bot, its data doesn't).
  Offered while planning B6 (2026-12-04), not taken yet.
- **Exploring a schema library for the dashboard's JSON** (zod or
  valibot; the owner, 2026-12-19, low priority, after reviewing P7's
  PR). Today each `/api/` route reads its body with a hand-written
  reader (`readSettingsForm`, `readFollowUpChange`) and each `web/src`
  client checks the bot's answer with hand-written type guards. A
  schema per shape would give its type and its check together and cut
  that boilerplate on both sides. To weigh first: bundle size on
  `/app`, Node's type stripping on the bot (decision 0019), and that
  it's a runtime dependency, so the owner's call, likely with a record;
  then one area moved per PR.
- mcskin.me as a fallback when mc-heads.net fails for a player's skin,
  on the dashboard and in webhook avatars (the owner, 2026-12-15, after
  reports of users not getting their skin): what to find out first, and
  why Discord's side needs a check before posting, are in
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md#after-this-plan).
  Its own threat-model record (decision 0037).
- Two pairings of one server at once (two members, or two browser tabs
  each with its own form) both pass `pairBridge`'s limit check before
  their webhooks' `await`, so a server can pass its 10 bridges by a few.
  Re-checking the count inside `createBridge`'s insert would close it
  (from A8f's second part's review, 2026-11-25).
- End the pre-release phase (decision 0003) before the first bridge is
  paired in a server the owner doesn't run: a reset would then delete
  other people's webhooks, keys and links. The owner's call; from
  reviewing the decisions' consequences (2026-11-23).
- `npm run deploycommands` opens `bot.db` (the command files import
  storage, so `core/database.ts`), and the deploy runs it right after
  restarting the bot: on a deploy with a migration, both race to migrate
  and to snapshot first, and the loser fails (a duplicate column, or
  busy). Registering commands shouldn't need the database (from review
  of the VM snapshots, 2026-11-23).
- An alert from `mcbridge` when the server has started but no line is
  recognised for a long while, so a Minecraft update that changes the
  log's format doesn't silently stop the bridge (decision 0005).
- Data for servers the bot was removed from while offline:
  `GuildDelete` never arrives for them (a deploy's seconds, or an
  outage), so what every area keeps about them (reminders, trial
  members, Lodestone, collections, automations, Minecraft bridges, links
  and keys, settings) stays in `bot.db`. When the
  bot is ready, it could delete the rows of servers not in its guild
  cache, once it's checked that every server it's in is in the cache
  then, unavailable ones included (from A8d's storage PR, 2026-11-24).
- An ESLint rule letting only `storage.ts` files import `db`, if an area
  is ever found querying another's tables (decision 0004; new tooling,
  so only for a real case).
- Tidy the schema while pre-release, when a feature touches it:
  `guild_settings` has no row until `/reminder master` is used, which is
  why the due query needs the `LEFT JOIN` with `NULL` handling; and
  `last_sent_at = 0` stands for "never sent".
- The status embed after a snooze ends: it's rebuilt only when a reminder
  sends or a command changes something, so its 💤 label can stay until
  the next send (the time it shows stays correct). Same staleness as "due
  on next check" already has.
- A snooze with "wait a full interval" set while that reminder's send is
  in flight: recording the send overwrites the snooze's `last_sent_at`, so
  it sends when the snooze ends instead of an interval later (comment in
  `src/reminders/storage.ts`). Fix with `MAX(last_sent_at, ?)` in the send records if it
  ever matters.
- A minimum coverage threshold in CI (Vitest's `coverage.thresholds`), and
  the HTML coverage report as a CI artifact.
- Structured logging (for example `pino`) with levels, in place of
  `console.log`/`console.error`. A runtime dependency.
- A `CHANGELOG.md`. The squash-merged history with conventional titles
  covers it while there are no users or releases.
- Dependabot version updates (`.github/dependabot.yml`); security updates
  are already on.
- The rest of the web dashboard (D2 onwards: editing reminders, after
  [`plans/dashboard-pages-to-app.md`](plans/dashboard-pages-to-app.md)
  moves the reminders page to `/app`; collections and Lodestone are
  done), after the tracks in Next up:
  [Track D](plans/minecraft-ff14-features.md#track-d-web-dashboard)
  says why it waits and what it needs (its libraries being the owner's
  decision). Before D2, from reviewing decision 0012's consequences
  (2026-11-24): anything that changes data checks access with Discord
  fresh, skipping the 30 s cache, so a demoted moderator can't edit in
  that window; and decide whether the dashboard should follow a
  server's command permissions (Server Settings → Integrations) rather
  than Manage Server alone, so moderators given `/reminder` without
  Manage Server can use it too (readable through Discord's API with
  the bot's token).
- Custom emoji limited to certain roles: the warning doesn't check
  whether the bot has one of the emoji's roles, so such an emoji can still
  show as text unwarned.
- Bot-owned application emoji (usable anywhere, no Use External Emojis
  needed), for example for bundled reminder icons.
- **Demo videos of `/app` pages with Playwright** (the owner's ask,
  2026-12-29, as in their other projects): a script recording a page
  in the built site (`npm --prefix web run preview`) against fake data,
  for PRs and for sharing. Playwright is a new dev dependency, so the
  owner's call, and its PR names the friction it fixes. It needs no
  claude.ai connector (decision 0048 keeps those off): it runs in the
  session or container like the tests. Open: how a video reaches a PR
  (GitHub's attachments take a browser upload; committing one bloats
  the history; an Actions artifact is a workflow change, the owner's),
  and whether the cloud's Limited network allows Playwright's browser
  download (else a custom allowed domain). The bot's side in Discord
  can't be recorded there: no session has a Discord token.
