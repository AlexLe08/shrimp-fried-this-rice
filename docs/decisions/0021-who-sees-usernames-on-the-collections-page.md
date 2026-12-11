# 0021: On the collections page, members' usernames are for the server's owner, the roles they choose, and Manage Server if they allow it

Status: Accepted · 2026-12-04; superseded in part by [0030](0030-feature-settings-on-the-server-settings-page.md) (the owner chooses on the settings page)

## Context

The dashboard's collections page (B6) shows any member of the server
every member's progress on a collection, as `/collection view` already
shows anyone's progress to anyone in Discord. The owner's calls of
2026-12-04: members appear by their name in the server (their server
nickname, or failing that their Discord display name), as B5's export
names them (`/collection view` shows the display name, not the server
nickname); one the bot doesn't know right now (it hasn't seen them
since it restarted, or they've left: without the Server Members intent
it isn't told) appears as "Unknown member".

A Discord user has three names. Discord's docs, read 2026-12-04, call
them the `username` ("the user's username"), the `global_name` ("the
user's display name, if it is set") and a member's `nick` ("this
user's guild nickname"). Discord shows the nickname, else the display
name, else the username (from memory; the docs don't say). Display names and nicknames are chosen freely,
so two members can share one; the username is the handle (`@name`)
that tells them apart. (The docs' user page still calls usernames "not
unique across the platform", from before Discord's 2023 move away from
`#1234` tags; that they're unique since is from memory.) Each also has
a numeric user ID.

The owner wants members' usernames on the page, not their IDs, and
shown only to those they choose: a role or roles of their choice, and
Manage Server only if they turn it on, off by default. A server's
Minecraft pages already follow the same pattern of an owner choosing a
role, rather than a blanket permission
([0013](0013-bridge-pages-by-owner-or-allowed-role.md)). B5's CSV export
keeps carrying IDs, for whoever may run `/collectionadmin` (Manage
Server by default, or what the server grants in Server Settings →
Integrations, which the dashboard can't read: the roadmap's Later
list).

Where the usernames show, weighed with the owner:

| Place | Cost |
|---|---|
| **A column in the page's member summary (a row per member)** | The summary gets wider for those who see it |
| A section that expands on the same page | A second list of the same members, matched up by eye |
| A row under the grid's member columns | Every column widens, across hundreds of rows |
| A page of its own, for moderators | A page to keep for one column; a better home once moderators have actions on members (D2) |

## Decision

On a server's collections page, members' usernames are shown to the
server's owner, to members with one of the roles the owner chooses, and
to members with Manage Server when the owner turns that on, which it
isn't by default; in each case not while in timeout, as 0012 and 0013
count. The owner sets this on a page of their own. Usernames appear as
a column of the member summary, and the bot leaves them, and member
IDs, out of what it sends anyone else. The page shows no member IDs.

**Why:**

In the event of server nicknames or display names that are the same, the option to have usernames be visible can help server owner and their allowed roles pick out who is who. While a username is visible for any member via profile, it still allows for some tidiness if members were more known and referred by their server nickname or display name, and to leave out the username in most cases where it's not necessary.

## Consequences

- The rule is enforced in the bot, not by hiding: for a member without
  the right, usernames and IDs are absent from the page's data and its
  live updates ([0020](0020-live-updates-over-server-sent-events.md)),
  and the members' columns are keyed by their place on the page, not by
  ID. A test reads both as a plain member and finds neither. It hides
  them on the dashboard only: anyone in the server can still open a
  member's profile in Discord, so it keeps the page tidy and gives the
  owner the say, rather than keeping a secret.
- A known member's username comes with them from the cache. For an
  "Unknown member", the bot asks Discord by ID (Get User, which
  "Returns a user object for a given user ID", with no intent or shared
  server stated), so those with the right see who left, too. Only for
  a viewer with the right, at most once per user per hour (usernames
  rarely change), as each is a call on the REST queue the reminders
  share. Tried on the dev bot before it's relied on.
- Several "Unknown member"s are numbered by their place among all the
  collection's members, in the order they joined, so a number doesn't
  shift when another of them becomes known again, and a member without
  the right can still tell them apart on the page.
- No extra Discord call for the right itself: the fetch that answers
  the guard (0012) carries the member's roles and permissions, and the
  server's owner comes from the bot's cache, as for bridges. A change of
  roles applies within that answer's 30 s, and an open page's stream
  re-checks.
- A new migration stores, per server, whether Manage Server counts and
  which roles do, capped at 10 roles. A deleted role is taken off the
  list when Discord reports it deleted (the role delete event, which
  the `Guilds` intent the bot already has brings), so the settings page
  never offers one that's gone. The bot leaving
  a server deletes its settings with its collections, and
  `__resetForTests` clears the new table.
- The setting is the collections page's. If another page comes to show
  usernames, whether it shares this setting is decided then; it's
  stored with the collections until then.
- Moderators who manage collections with `/collectionadmin` but hold
  none of these rights see names only on the page; the owner adds their
  role. The export still gives them every ID.
