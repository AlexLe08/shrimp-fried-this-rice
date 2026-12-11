# 0030: A server's feature settings on the server settings page

Status: Proposed · 2026-12-11

## Context

[0025](0025-server-settings-admin-and-moderator-roles.md) made one server
settings page in `/app` for the settings every feature reads: the admin and
moderator roles, the notices channel, and which roles can't use the admin
commands yet (D2a, #143 to #152). Three settings that are a server's own,
one each for a feature, were set elsewhere:

- **Who sees members' usernames on the collections page**
  ([0021](0021-who-sees-usernames-on-the-collections-page.md)): the owner
  set it "on a page of their own", `/app/servers/<id>/collection-settings`
  (B6e, #136 and #137), linked from `/servers` and the navigation for the
  owner only.
- **Trial member follow-ups** (E1, #39 to #41): where `/recruit` posts a
  follow-up, which role it pings and after how many days, set with
  `/recruit config`, a moderator's command (`settings/commandAccess.ts`).
  Choosing the channel again also resumes follow-ups paused by a refused
  post.
- **All of a server's reminders on or off**, `/reminder master`, an admin's
  command, which also refreshes the `/reminder status` embed.

After the refactor that followed automations (#179 to #184), the owner
asked on 2026-12-11 for settings that could be shared to go onto the
settings page, and then that all three move there.

Options for each:

| Option | Cost |
|---|---|
| **A section of the settings page, the command kept** | Two ways to change one setting, each checking the same rules |
| A section of the settings page, the command removed | A command users may use goes, and moderators lose `/recruit config` (the page is the admins') |
| As now, each where it is | A server's settings spread over a page, its own page and two commands |

## Decision

The three settings move onto the server settings page, each as a section of
its own loaded apart from the rest, as the notices channel is: who sees
usernames for the owner alone (the page they had goes, and its path opens
the settings page), and trial member follow-ups and the reminders' switch
for the server's admins. `/recruit config` and `/reminder master` stay, for
now, and write the same settings.

**Why:** TODO(Alex)

## Consequences

- 0021 is superseded in part: the owner chooses who sees usernames on the
  settings page, not on a page of their own. Who decides, and what the
  setting does, are unchanged. Its routes under `/api/` stay as they are,
  the owner's alone.
- The navigation and `/servers` lose the "Who sees usernames" link; the
  settings page, which the owner always reaches as an admin, is where it is.
- The follow-ups section is the admins', as the page is: moderators, who
  may run `/recruit`, keep `/recruit config` for it. Its checks are the
  command's (a text channel; a role the admin could ping themselves there,
  checked when the role or channel changes, never `@everyone`; 1 to 365
  days), with one more, as for the notices channel: a channel the admin can
  post in. Choosing the channel there resumes paused follow-ups as the
  command does.
- The reminders' switch refreshes the status embed as the command does.
- Keeping both commands leaves two ways to change one setting. Whether
  `/recruit config` and `/reminder master` go, once the page has been used,
  is the owner's call; command names are cheapest to change while the bot
  is pre-release (0003).
- A setting a feature adds later goes on the settings page as a section,
  rather than on a page or command of its own, unless a record says why.
