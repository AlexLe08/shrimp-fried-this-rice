# 0029: Who sees usernames on the collections page follows the server's tiers

Status: Accepted · 2026-12-11

## Context

[0021](0021-who-sees-usernames-on-the-collections-page.md) (2026-12-04)
gave members' usernames on the collections page to the server's owner, to
the roles the owner chose, and to members with Manage Server once the
owner allowed it, set on a page of the owner's own
(`/app/servers/<id>/collection-settings`, B6e, #136 and #137). Its two
tables, `collection_guild_settings` and `collection_username_roles`, came
with migration 8.

[0025](0025-server-settings-admin-and-moderator-roles.md) (2026-12-07)
then gave every server admin and moderator roles, on a settings page every
feature reads: admins are the owner, Administrators, the admin roles, and
Manage Server once the server counts it; moderators are the admins and the
moderator roles. The collections' moderators already act on other members
there (B8, [0024](0024-dashboard-moderator-edits-saved-and-noticed-once.md)),
so the roles a server trusts with members were chosen twice: once as
moderators, once as those who see usernames.

On 2026-12-11 the owner cancelled moving the usernames setting onto the
settings page (with two other single-feature settings, #185 to #187: a
setting used by one feature stays with it), and asked instead that who sees
usernames follow the admin and moderator roles, so the setting goes. An
earlier draft numbered 0029 (#178, command triggers for automations) was
withdrawn before it merged; this record takes the number.

| Option | Cost |
|---|---|
| **The moderator tier (admins included)** | A role the owner chose that isn't a moderator role loses usernames, and moderators gain them |
| The admin tier only | Moderators, who edit members' entries, would act on members they can tell apart only by display name |
| Keep the owner's own setting | Two lists of trusted roles to keep in step |

## Decision

Members' usernames on the collections page go to the server's moderators,
its admins included, by the server settings' tiers; no one in timeout. The
owner's own setting, its page, its routes and its tables go.

**Why:** Moderators and admins as defined by the server owner will likely need to know a user's actual username and not just the server nickname for various reasons, this could be for editing purposes where a server nickname might be the same between members, so username can be used here. This option makes it possible over just the admin tier. Ideally we're also not keeping two lists of trusted roles when one list can serve as the main source of truth for moderators and admins.

## Consequences

- 0021 is superseded in part: who sees usernames. The rest stands: members
  carry no user ID for anyone, usernames are a column of the member
  summary, and the export carries no member IDs.
- Migration 13 drops `collection_username_roles` and
  `collection_guild_settings` (not additive; agreed with the owner on
  2026-12-11), so a server's choices are lost: what each server's
  moderators see changes on the deploy, without a notice. The chosen
  roles aren't made moderator roles, which would also let them edit
  members' entries. Instead, before the deploy, the owner checks the
  latest off-VM copy of `bot.db` (`ORACLE_CLOUD_DEPLOYMENT.md` section
  11) for servers with chosen roles or Manage Server allowed, and makes
  those roles moderator roles afterwards where they should keep seeing
  usernames. The snapshot the bot saves before migrating keeps the old
  tables, should a server's choices be needed again.
- `collectionSettings` (below) is temporary: the roadmap's Later list
  tracks its removal.
- `GET`/`POST /api/servers/<id>/collection-settings` go, and with them the
  dashboard's `owner` route level, which had no other route; the
  `ServerRights.owner` right goes too. A page for the owner alone would
  bring the level back.
- `GET /api/servers/<id>` keeps `collectionSettings`, always false, for a
  site built before this: the deploy restarts the bot before it publishes
  the site, and that site drops its whole navigation without the key.
  Remove it once that site is gone.
- Making a role a moderator role now shows its holders usernames too. The
  settings page's warning, that whoever can give an admin or moderator
  role can make themselves one, covers this as well.
