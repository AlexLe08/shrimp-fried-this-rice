# 0025: A server settings page shared by every feature: admin and moderator roles, and a notices channel

Status: Accepted · 2026-12-07

## Context

Who may do what on the dashboard is decided feature by feature today:

- A server's settings pages (its reminders) are for **Manage Server**,
  not in timeout ([decision 0012](0012-dashboard-checks-server-access-itself.md)).
- Its Minecraft bridges are for the **owner and one allowed role**
  (`minecraft_guild_settings.allowed_role_id`, set on the owner's Hono
  page `/servers/:guildId/minecraft/role`;
  [decision 0013](0013-bridge-pages-by-owner-or-allowed-role.md)), and
  deliberately not for Manage Server: 0013's Why asks for the owner to
  choose roles "rather than solely relying on a blanket permission
  check".
- Members' usernames on the collections page are for the owner, the
  roles they choose, and Manage Server if they allow it
  ([decision 0021](0021-who-sees-usernames-on-the-collections-page.md)).
- The admin commands (`/reminder`, `/recruit`, `/collectionadmin`)
  default to Manage Server, which a server widens in Server Settings →
  Integrations.

B8 (moderators' actions on the dashboard, decision 0024, proposed in
#142) would have added Manage Server for collections' moderator
actions and a collections-only notices channel. Before it, the owner
asked (2026-12-07) for one settings page shared by every feature, as
other well-known bots have, so a role is made "admin" once and each
feature reads it, beginning with which roles count as admins beside the
owner and Manage Server.

What other bots do (Dyno's docs, read 2026-12-07): General Settings has
**Manager roles**, who change every setting and use every command, and
which only the owner or an Administrator may add; the Moderation module
has **Moderator roles** for its moderation commands; each command can
also have allowed roles. Carl-bot's own docs weren't found.

What Discord allows (its docs, read 2026-12-07): a bot can't change who
may use its slash commands. Editing command permissions takes a user's
OAuth2 Bearer token with the `applications.commands.permissions.update`
scope; a bot token is refused (error 20001). A command's default member
permissions are set when it's registered, for every server. Whether the
bot's own token may **read** a server's command permissions isn't
stated (discord.js's `fetch` takes no token). Probed on the dev bot
(2026-12-07, REST only, read-only, the owner's OK): `GET
/applications/{app}/guilds/{guild}/commands/permissions` with the bot's
token answered 200 in both of its servers, an empty list as neither had
an override, in 94 to 263 ms; a single command's answered 404, code
10066 "Unknown application command permissions", which is Discord's "no
override for it", not a refusal. Again with an override the owner set
in Integrations on a dev server (`/reminder`, a role allowed and one
channel allowed): both reads answered 200 with the two entries, the
role by its id (type 1, `permission: true`) and the channel by its own
id (type 3), not the "All Channels" id (the server's id minus one); in
103 to 111 ms. No `@everyone` entry was sent, as it wasn't changed.
A third time, with `@everyone` denied and "All Channels" set as well:
`@everyone` came as a role entry with the server's own id
(`permission: false`), "All Channels" as a channel entry with the
server's id minus one (`permission: true`), beside the earlier two;
those two reads took 2.0 and 2.6 s, against about 0.1 s before. A
fourth time, with a role allowed in Integrations for the bot as a whole
and `/reminder`'s own overrides gone: the server's list held one entry
keyed by the application's id, the role allowed, also answered for the
application's id as the command (200, 99 to 113 ms), and `/reminder`
answered 10066 again. A command with overrides of its own and the
application-wide ones at once wasn't tried then; the fifth probe
below did, once. A fifth time (after
D2a-4b, 2026-12-07), in the Discord client rather than REST: a role
with neither Manage Server nor Administrator, `@everyone` without them
either, allowed in Integrations for the bot as a whole and not on any
command: a second account holding only that role saw neither
`/reminder` nor `/recruit` (both defaulting to Manage Server); once
the role was allowed on `/reminder` itself as well, the bot-wide
allow still in place, `/reminder` appeared for it: the command's own
allow won.

Weighed with the owner:

| Question | Options | Chosen |
|---|---|---|
| How dashboard roles reach the admin commands | Commands keep Manage Server by default, the settings page shows which admin or moderator roles can't use them yet and links to Integrations; the commands lose their default permission so every member sees them and the bot refuses at run time (Dyno-like, against CLAUDE.md's rule for settings commands); the owner grants the extra OAuth2 scope and the dashboard writes the command permissions for them (token handling, and it overwrites Integrations) | The first |
| Tiers | One (admin); two (admin and moderator) | Two |
| Who changes the admin roles | The owner and Administrator, as Dyno; the owner alone, as 0013 and 0021 | The owner and Administrator |
| The bridges' allowed role | Kept beside admins; folded into the admin roles; left as is | Folded into the admin roles |
| "Manage Server counts as admin" by default | On (Manage Server keeps the dashboard's settings pages, and gains the bridges); off (admins are the owner, Administrators and the chosen roles, as 0013 asked for bridges) | Off |
| Where the allowed role goes | An admin role (its holders gain every admin right); a moderator role (they lose the bridges, an admin right) | An admin role |

## Decision

A **Server settings** page in `/app`, read by every feature, holding:

- **Admin roles.** A server's admins are its owner, members with the
  Administrator permission, members with Manage Server (while "Manage
  Server counts as admin" is on; it's off unless the owner or an Administrator turns it on),
  and members with
  an admin role, those by permission or role not in timeout (Discord
  can't time out the owner or an Administrator). Admins have every right the dashboard
  gives by server: its settings, reminders, Minecraft bridges, the
  collections' catalog, and everything moderators may do. Only the
  owner and Administrators change the admin roles and the Manage Server
  switch.
- **Moderator roles.** A server's moderators are its admins and members
  with a moderator role, not in timeout. A role is in one tier at most;
  making a role an admin role, or taking it out of the admin roles
  (moving it to the moderator roles included), is the owner's and
  Administrators' alone. They may do a feature's
  day-to-day actions on other members, which each feature names (first
  B8's: editing a member's collection entries and taking a member out).
  Admins change the moderator roles.
- **Notices channel.** The one channel where the bot tells members of a
  change made to their data from the dashboard (first B8's notices,
  decision 0024). Admins choose it, among the channels they can view and
  send in themselves, so no one points the bot's pings where they
  couldn't post.
- **Command access.** Each admin command has a tier: `/reminder` the
  admins', `/recruit` and `/collectionadmin` the moderators' (with
  `/collectionadmin`'s catalog the admins', below). For each, whether
  each role of its tier (admin roles for an admin command, admin and
  moderator roles for a moderators' one) may use it in Discord, with a link to
  Server Settings → Integrations where one can't, as the bot can't
  change it itself. The commands keep Manage Server as their default.

The bridges' allowed role becomes an admin role: the bridges follow the
admins, and the owner's Minecraft role page goes, replaced by this one.
This settles what 0012's last Consequence left for D2: Integrations'
overrides of the commands are shown here, not followed.

**Why:**

After using the dashboard as it is, I found friction in the settings being hidden in each feature or unclear on who can or cannot do what. This will surely be resolved with more detailed frontend design which will occur later in the roadmap, but for now I believe the bot needs to start unifying commonly shared settings together in one place before moving on the further feature work.

Server owner and Administrators have rights to all the features by default simply by nature of how Discord treats those positions permissions. While it is normal for those with manage server permission to also be included by default, I elected to go with off by default, for cases where someone might have the permission relevant role for server related tasks or for different bot features, but may not be wanted for this bot.

## Consequences

- Decision 0012 is superseded in part: the dashboard's server rights are
  the admins' and moderators', not Manage Server, which is an admin only
  once the owner or an Administrator turns the switch on. Its fresh fetch of the member with
  Discord, its 30 s answer and a write checking afresh stand: the same
  fetch carries the member's roles and permissions, so the tiers cost no
  extra call.
- Decision 0013 is superseded in who manages bridges: they're the
  admins. Its one guard admitting any right, then a check per route,
  stands, as 0014 continued it.
  With "Manage Server counts as admin" off, as it is by default, 0013's
  rule that a blanket permission alone doesn't manage bridges (the
  owner, Administrators and the chosen roles do) holds for every admin
  right at once. Administrators manage bridges either way, which 0013 didn't
  allow; an Administrator can give themselves any role below theirs, so
  excluding them protected little.
- **What changes on deploy** (the owner's calls, 2026-12-07): the
  allowed role, copied into the admin roles, gains every admin right
  (reminders, the collections' catalog, the moderator roles, the
  notices channel), not the bridges alone; and Manage Server alone
  (without Administrator or an admin role) loses the dashboard's
  reminders page, which 0012 gave it, until an admin role is given or
  the switch turned on. The admin commands keep Discord's Manage Server
  default, so `/reminder` and `/recruit` don't change in Discord; but
  `/collectionadmin`, checked by tier per subcommand (below), is refused
  to Manage Server alone, as its admin and moderator subcommands are,
  until the same role or switch.
- Decision 0024 (proposed) changes with this one: its moderator actions
  are the moderators', and its notices channel is this page's. Decision
  0021 doesn't change: who sees usernames stays its own setting, as it's
  about privacy, not who acts; whether its "Manage Server" becomes
  "admins" is for later.
- When this record is accepted, 0012's status becomes "extended by
  0013; superseded in part by 0025 (admin and moderator roles)", 0013's
  "superseded in part by 0025 (who manages bridges)", and the index's rows with them.
- Schema: tables for the server's settings (the switch and the notices
  channel) and its roles (a role and its tier), owned by a `settings/`
  area's storage, with a role Discord reports deleted taken off and a
  server's rows gone when the bot leaves it. The allowed role is copied
  into the admin roles and `minecraft_guild_settings`, which holds
  nothing else, dropped: not additive, so it
  needs the owner's OK; pre-release (README's Status), a reset is the
  other way (decision 0003).
- The dashboard's access levels in `ROUTE_ACCESS` change: `server` and
  `bridges` become `admin`, a new `moderator` is added, and `owner`
  stays for the owner's own settings (0021's); the test trying each
  route with each other right covers the new levels.
- Two gates for a command: Discord's, per command (default Manage
  Server, widened in Integrations), and the bot's, per subcommand where
  one command mixes tiers (`/collectionadmin`'s catalog for admins, its
  `entry` and `member` for moderators). A role must pass both, which the
  command access section makes visible; without it a moderator role
  granted `/collectionadmin` in Integrations could change the catalog.
  Commands that are one tier throughout (`/reminder`, `/recruit`) keep
  Discord's gate alone.
- That bot gate changes `/collectionadmin` for a server that followed
  the plan's advice to grant it to a mod role in Integrations: that
  role's members are refused its subcommands until the role is made a
  moderator (or admin) role here. The refusal names the settings page.
- Command access reads the server's command permissions with the bot's
  own token, which the dev bot's probes showed Discord answers, with
  the overrides as set (Context). It works out per role, at the server
  level, whether the role may use the command, by Discord's flowchart
  for command permissions (`images/new-permissions-flowchart.svg` in
  Discord's docs repository; the docs page's text doesn't say how the
  levels combine): a role with Administrator always may; else the
  command's own entry for the role decides, else the command's
  `@everyone` entry; else an application-wide entry for the role, else
  for `@everyone`, refuses if it says no, but one that says yes only
  goes on to the next step, so allowing a role for the bot as a whole
  doesn't get it past the command's default; last, the command's
  default permission against the role's and `@everyone`'s permissions.
  So the step it gives is to allow the role on the command itself. It
  says when channel entries narrow that further (the command's entry
  for a channel, then its "All Channels", then the application's),
  rather than judging each channel. Every kind of entry was seen in
  the probes: a role, `@everyone`, a channel and "All Channels" on a
  command, and a role for the application as a whole (keyed by the
  application's id). How the two levels combine is from the
  flowchart; the fifth probe (Context) bore out its rule that an
  application-wide allow doesn't get past the default, where the
  command's own allow does. As a read took up to 2.6 s, the section
  loads on its own after the rest of the page. Each check is two REST calls (the
  bot's commands and the server's command permissions), so the page
  asks only when opened, after a save, or when asked again, not on
  every load of others.
- Administrators are told apart by their permission, from the same
  fetch; a member gaining a role or the permission is an admin within
  the 30 s answer, as a lost Manage Server applies within it today.
- The page is the first of a server's settings shared by features, so
  it's also where the dashboard's per-server navigation starts (a
  sidebar of the server's features, as other bots' dashboards have).
- Not covered: per-command allowed roles (Dyno has them), protected
  roles, and logging channels for anything but the notices; each waits
  for a feature that needs it.
