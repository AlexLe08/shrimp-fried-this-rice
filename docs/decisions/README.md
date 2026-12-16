# Decision records

One short file per decision that shapes the bot or how it's worked on,
numbered in order: what was decided, the context it was decided in, and
what follows from it. They record why things are the way they are, so a
later change can tell a deliberate choice from an accident.

- A new record copies [`0000-template.md`](0000-template.md) as the next
  number, and goes in the PR that acts on the decision (or its own, if
  nothing changes yet).
- A record isn't rewritten once accepted. To change a decision, write a
  new record and set the old one's status to `Superseded by NNNN`, or
  `superseded in part by NNNN (what changed)` when the rest still stands.
- A record the owner hasn't decided yet has the status
  `Proposed · date`. It can be edited or withdrawn until the owner writes
  the Why and sets it to `Accepted · date`; until then it isn't in force.
- The **Why** is the owner's. Claude drafts Context and Consequences from
  the history and leaves the Why as `TODO(Alex)`.

Design notes from before these records (global command registration,
personal DM settings keyed by user only, warn-but-save on missing channel
permissions, one status embed per server) are in the README's Features
and Design notes sections; the history behind them is in
[`../roadmap.md`](../roadmap.md)'s Done.

| Record | Decision | Status |
| --- | --- | --- |
| [0001](0001-workflow-from-wol-character-panel.md) | Work the way wol-character-panel does: worktrees, small squash-merged PRs, a reviewer pass | Accepted · 2026-11-19; superseded in part by 0026 (agents' branch names) and 0037 (how small a PR is, and where to cut one) |
| [0002](0002-schema-migrations-with-user-version.md) | Schema migrations in `storage.ts`, versioned by SQLite's `user_version`, applied on startup | Accepted · 2026-11-19 |
| [0003](0003-pre-release-schema-resets.md) | Before the bot has users, a breaking schema change may reset the database instead of migrating | Accepted · 2026-11-19 |
| [0004](0004-feature-storage-modules.md) | `core/database.ts` opens SQLite and owns the schema; each area's storage module queries it | Accepted · 2026-11-20 |
| [0005](0005-minecraft-bridge-webhook-helper.md) | The Minecraft bridge is a separate, dependency-free helper beside the server, posting through a webhook | Accepted · 2026-11-21; superseded in part by 0006 (Discord to Minecraft chat) and 0007 (players linking their Discord account), and 0015 (the bot learns the server's state from the helper) |
| [0006](0006-discord-to-minecraft-chat.md) | Discord to Minecraft chat goes through the bot (the helper connects out to its endpoint) and is set up in the dashboard | Accepted · 2026-11-22; superseded in part by 0008 (reached through a Cloudflare Tunnel with no inbound port; the helper's traffic is encrypted end to end across it) and by 0010 (chat missed while the bot restarts is caught up), and by 0015 (a mark on each message posted while the server is down) |
| [0007](0007-players-choose-their-picture-from-discord.md) | Players in the Discord server choose their picture in the dashboard, after linking their account by a code typed in game | Accepted · 2026-11-22 |
| [0008](0008-dashboard-hostname-and-https.md) | The dashboard is served at `shrimp-fried-rice.alexle.dev` (the owner's domain, DNS on Cloudflare) through a Cloudflare Tunnel | Accepted · 2026-11-23; superseded in part by 0019 (`/app` is served by Cloudflare, not the tunnel) |
| [0009](0009-dashboard-on-hono.md) | The dashboard runs in the bot on Hono (`hono`, `@hono/node-server`), pages through its `html` helper; the helper long-polls | Accepted · 2026-11-23; superseded in part by 0019 (new pages are a React app built with Vite) and 0038 (the remaining pages move to `/app`) |
| [0010](0010-catch-up-after-bot-restarts.md) | The bot catches up on bridge chat it missed while restarting, from the channel's recent history | Accepted · 2026-11-23 |
| [0011](0011-off-vm-backups.md) | Encrypted copies of `bot.db` (age, to the owner's public key, with `age-encryption`) go daily to Oracle Object Storage through a write-only URL | Accepted · 2026-11-24 |
| [0012](0012-dashboard-checks-server-access-itself.md) | The dashboard asks Discord, through the bot, which servers a user may manage (Manage Server, not in timeout), instead of the `guilds` scope at login | Accepted · 2026-11-24; extended by 0013 (a server's Minecraft pages follow its owner and allowed role instead); superseded in part by 0025 (admin and moderator roles) |
| [0013](0013-bridge-pages-by-owner-or-allowed-role.md) | A server's Minecraft pages are for its owner and the role they allow; the server guard admits either right and each route checks its own | Accepted · 2026-11-25; superseded in part by 0014 (the guard admits any member, for My Minecraft accounts) and 0025 (who manages bridges) |
| [0014](0014-any-member-reaches-their-own-minecraft-accounts.md) | Any member reaches their own Minecraft accounts page; the server guard admits any member and each route requires its own right | Accepted · 2026-11-26 |
| [0015](0015-helper-reports-server-state-to-the-bot.md) | A paired helper reports its server's state (up or down, players on) to the bot, kept in memory, shown in the dashboard; the bot reacts ⛔ to chat posted while the server is down | Accepted · 2026-12-02; superseded in part by 0016 (the ⛔ explained once per outage; a refused bridge tried again after 10 minutes), 0017 (each bridge chooses whether it reacts, and with which emoji) and 0018 (also while RCON fails with the server up, or the helper is away) |
| [0016](0016-explain-the-down-mark-in-the-chat-channel.md) | The bot explains the ⛔ once per outage in the chat channel, through the bridge's webhook, and tries a refused bridge again after 10 minutes | Accepted · 2026-12-03; superseded in part by 0017 (the time between two posts is each bridge's setting) and 0018 (also while RCON fails with the server up, or the helper is away) |
| [0017](0017-bridge-managers-configure-the-down-mark.md) | A bridge's managers choose its down mark: the reaction on or off and its emoji, the post on or off, and the time between two posts | Accepted · 2026-12-03 |
| [0018](0018-mark-chat-while-rcon-fails-or-the-helper-is-away.md) | The bot marks chat that can't reach the game while RCON fails with the server up (as the helper reports it) or while the helper is away (no session, the bot up 2 minutes), with each bridge's down mark and a post line per reason | Accepted · 2026-12-03 |
| [0019](0019-dashboard-pages-in-react-at-app.md) | The dashboard's new pages are a React app (TypeScript, Vite) in `web/`, built in GitHub Actions and served by Cloudflare at `/app` on the dashboard's hostname; their data comes from the bot under `/api/` | Accepted · 2026-12-04; superseded in part by 0022 (a reload when the bot's version changes under an open page) and 0038 (today's pages and the bare address move to `/app`) |
| [0020](0020-live-updates-over-server-sent-events.md) | Pages get live updates from the bot over server-sent events, one stream per open page, told by an in-process notifier after each change | Accepted · 2026-12-04 |
| [0021](0021-who-sees-usernames-on-the-collections-page.md) | On the collections page, members' usernames (not IDs) are for the server's owner, the roles they choose, and Manage Server if they allow it (off by default), as a column of the member summary | Accepted · 2026-12-04; superseded in part by 0029 (who sees usernames follows the server's tiers) |
| [0022](0022-reload-when-the-bot-changes-under-an-open-page.md) | An open `/app` page asks for a reload once the bot reports another version than the page first saw, not when it differs from the site's build | Accepted · 2026-12-05 |
| [0023](0023-moderator-changes-ping-the-member.md) | A moderator's `/collectionadmin entry` or `member remove` that changes something pings the member in the open, in the command's channel; refused, with nothing changed, where the member can't see it | Accepted · 2026-12-06; superseded in part by 0024 (on the dashboard, one notice per Save in the server's notices channel) |
| [0024](0024-dashboard-moderator-edits-saved-and-noticed-once.md) | On the dashboard, moderators and admins (0025) do what `/collectionadmin` does; a member's entries are changed by a Save that pings them once, in the server's notices channel, refused where they can't see it | Accepted · 2026-12-07 |
| [0025](0025-server-settings-admin-and-moderator-roles.md) | A server settings page shared by every feature: admins (owner, Administrator, admin roles, and Manage Server once switched on, off by default) and moderators (admins and moderator roles), a notices channel, and which roles can't use the admin commands yet; the bridges' allowed role becomes an admin role | Accepted · 2026-12-07 |
| [0026](0026-agent-handoff-through-status-file.md) | Agents (Claude Code, Codex CLI, free tools) follow `AGENTS.md`, hand off through `docs/status.md` updated in every commit, and work on branches named `<agent>/<type>-<what>` | Accepted · 2026-12-10 |
| [0027](0027-server-members-intent.md) | The bot requests the privileged Server Members intent, with members as partials, so joins, role changes and departures reach it | Accepted · 2026-12-10 |
| [0028](0028-automations-as-a-typed-json-spec.md) | Automations: one typed JSON spec per rule (trigger, conditions, steps with waits), runs stored between steps, built by admins in `/app`; member triggers first, the role check-in and join roles as templates instead of `/rolecheck` | Accepted · 2026-12-10 |
| [0029](0029-usernames-follow-the-server-tiers.md) | Members' usernames on the collections page go to the server's moderators, its admins included, by the settings' tiers; the owner's own setting, page, routes and tables go | Accepted · 2026-12-11 |
| [0030](0030-an-ffxiv-page-with-lodestone-on-the-dashboard.md) | A server's FFXIV features on one page in `/app`, a section each with its own right; Lodestone news set up there only, its own feature emitting an event for automations later; `/recruit config` replaced by the page after a live try | Accepted · 2026-12-12 |
| [0031](0031-lodestone-news-from-an-outside-service.md) | Lodestone news read from Lodestone News, a community-run service, once per locale in use every 10 minutes, behind an interface a second source can join; maintenance posts with usable times become Discord scheduled events (C3) | Accepted · 2026-12-13 |
| [0032](0032-announcement-times-read-from-the-official-feed.md) | In `auto` mode, a dated announcement's times are read from Square Enix's Atom feed (regular expressions, no new dependency), and the bot makes the event only for one plain time or range to come within 120 days; anything else keeps the Create event button | Accepted · 2026-12-14 |
| [0033](0033-guild-scheduled-events-intent.md) | The bot requests the Guild Scheduled Events intent (not privileged), with scheduled events as partials, so an event it made from a Lodestone post and deleted in Discord is marked dismissed at once | Accepted · 2026-12-14 |
| [0034](0034-threat-model-of-the-admin-and-moderator-tiers.md) | Threat model and limits of 0025's admin and moderator tiers: what they defend against, the residual risks accepted (Manage Roles holders, the 30 s answer, one process), and when to revisit | Accepted · 2026-12-14 |
| [0035](0035-threat-model-of-automations.md) | Threat model and limits of 0028's automations: role escalation through the bot, loops and floods, specs, member data and restarts, six follow-ups the owner chose (author re-checks, no dangerous roles, a queued cap per server with moderator alerts for dropped runs, fewer automations), and when to revisit | Accepted · 2026-12-14 |
| [0036](0036-threat-model-of-the-lodestone-sources.md) | Threat model of 0031's and 0032's Lodestone sources, the bot's first outside input: what is checked before it reaches Discord, and the gaps to fix (answer size, items per read, link hosts, redirects) | Accepted · 2026-12-14 |
| [0037](0037-prs-sized-by-what-can-ship.md) | A PR is one behaviour that can be seen working once deployed, at most about 600 changed lines of production code (tests and docs not counted), cut by behaviour (bot side and page together) not by layer; security-relevant records carry a Threat model, every record its limits and a Revisit when line; the reviewer checks all three | Accepted · 2026-12-15 |
| [0038](0038-remaining-pages-and-bare-address-in-app.md) | The dashboard's remaining Hono pages and its bare address move to `/app` (a Cloudflare Redirect Rule for `/`, Hono redirecting too), page by page with no redirects from old addresses; JSON built field by field, configs shown once behind one-time tokens, outside images only on the accounts page's own `_headers` entry; a development hostname on its own tunnel, without Cloudflare Access (it asks for payment details); with its threat model | Accepted · 2026-12-16 |
