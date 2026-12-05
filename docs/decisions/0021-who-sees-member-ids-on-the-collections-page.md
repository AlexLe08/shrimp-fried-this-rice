# 0021: On the collections page, member IDs are for the server's owner, the roles they choose, and Manage Server if they allow it

Status: Proposed · 2026-12-04

## Context

The dashboard's collections page (B6) shows any member of the server
every member's progress on a collection, as `/collection view` already
shows anyone's progress to anyone in Discord. The owner's calls of
2026-12-04: members appear by their name in the server (their server
nickname, or failing that their Discord name), as B5's export names
them (`/collection view` shows the Discord name, not the server
nickname); one the bot doesn't know right now (it hasn't
seen them since it restarted, or they've left: without the Server
Members intent it isn't told) appears as "Unknown member"; and Discord
user IDs aren't shown to everyone.

IDs are what tells two members with the same name apart, or an
"Unknown member" from another, and what moderators look up or paste
elsewhere. B5's CSV export carries them, for whoever may run
`/collectionadmin` (Manage Server by default, or what the server grants
in Server Settings → Integrations). The dashboard can't read those
Integrations grants (the roadmap's Later list), only the member's
permissions and roles.

The owner wants to choose who sees IDs on the page: a role or roles of
their choice, and Manage Server only if they turn it on, off by
default. A server's Minecraft pages already follow the same pattern of
an owner choosing a role, rather than a blanket permission
([0013](0013-bridge-pages-by-owner-or-allowed-role.md)).

Where the IDs show, weighed with the owner:

| Place | Cost |
|---|---|
| **A column in the page's member summary (a row per member)** | The summary gets wider for those who see it |
| A section that expands on the same page | A second list of the same members, matched up by eye |
| A row of IDs under the grid's member columns | Every column widens for 17 to 19 digits, across hundreds of rows |
| A page of its own, for moderators | A page to keep for one column; a better home once moderators have actions on members (D2) |

## Decision

On a server's collections page, member IDs are shown to the server's
owner, to members with one of the roles the owner chooses, and to
members with Manage Server when the owner turns that on, which it isn't
by default; in each case not while in timeout, as 0012 and 0013 count.
The owner sets this on a page of their own. IDs appear as a column of
the member summary, and the bot leaves them out of what it sends anyone
else.

**Why:** TODO(Alex)

## Consequences

- The rule is enforced in the bot, not by hiding: for a member without
  the right, IDs are absent from the page's data and its live updates
  ([0020](0020-live-updates-over-server-sent-events.md)), and the
  members' columns are keyed by their place on the page, not by ID. A
  test reads both as a plain member and finds no ID. It hides IDs on the
  dashboard only: anyone in the server can still copy a member's ID in
  Discord with Developer Mode, so it keeps the page tidy and gives the
  owner the say, rather than keeping a secret.
- Several "Unknown member"s are numbered by their place among all the
  collection's members, in the order they joined, so a number doesn't
  shift when another of them becomes known again, and a member without
  the right can still tell them apart
  on the page; one with it sees their IDs.
- No extra Discord call: the fetch that answers the guard (0012) carries
  the member's roles and permissions, and the server's owner comes from
  the bot's cache, as for bridges. A change of roles applies within that
  answer's 30 s, and an open page's stream re-checks.
- A new migration stores, per server, whether Manage Server counts and
  which roles do, capped at 10 roles. A deleted role stops matching
  anyone; the settings page drops it when it next saves. The bot leaving
  a server deletes its settings with its collections, and
  `__resetForTests` clears the new table.
- The setting is the collections page's. If another page comes to show
  member IDs, whether it shares this setting is decided then; it's
  stored with the collections until then.
- Moderators who manage collections with `/collectionadmin` but hold
  none of these rights see names only on the page; the owner adds their
  role. The export still gives them every ID.
