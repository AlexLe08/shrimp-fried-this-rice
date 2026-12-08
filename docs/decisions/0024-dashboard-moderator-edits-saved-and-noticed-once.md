# 0024: A moderator's changes to a member's collection on the dashboard are saved together and ping the member once, in the server's notices channel

Status: Accepted · 2026-12-07

## Context

`/collectionadmin` (B4) is how a moderator changes a server's
collections and other members' part in them. The dashboard's
collections page (B6f) lets each member tick only their own column;
moderators' edits stayed `/collectionadmin`'s until Track D's D2
(editing in the dashboard), as B6's plan put it.

The owner asked, 2026-12-07, for the dashboard to do what
`/collectionadmin` does, so a moderator needn't type a command per
change. For another member's entries, the changes should wait for a
Save (or confirm) button rather than apply on each tick as a member's
own ticks do, so a moderator correcting several items doesn't ping the
member once per item, as a run of `entry` commands does today
(decision 0023's Consequences: "A run of entries for one member is a
ping each").

Decision 0023 tells the member of a moderator's `entry add`, `entry
remove` or `member remove` by an open reply in the command's channel,
and refuses the change where the member can't view that channel. The
dashboard has no channel of its own, so the notice needs another
place. Weighed with the owner:

| Place | Cost |
|---|---|
| **A collection notices channel, set once per server on the dashboard** | A setting and an additive migration; no dashboard edit to a member's entries until it's set; the bot needs to post there itself |
| The moderator picks a channel at each Save | No setting, but a step on every Save, and a list of channels the member can see for each member edited |
| No notice for the dashboard's changes | Goes against 0023's Why: the member is told, and a moderator's mistake or misuse shows |
| A DM to the member | Rejected by 0023: not in the server; fails for members whose DMs are closed |

Who may act, weighed too: Manage Server (`/collectionadmin`'s default
permission, and the dashboard's existing `server` level, decision
0012), the owner and a role they choose (as the bridge pages, decision
0013, which needs a setting), or the owner alone.

The owner's calls of 2026-12-07: a notices channel per server; Manage
Server; a member's entries (and taking a member out) first, the
catalog's actions (collections and items) after, each its own PR. Later
that day, before this record was accepted, the owner asked for a server
settings page every feature reads (decision 0025, proposed in its own
PR): admin and moderator roles, and the notices channel. So this
record's actions are the moderators' and admins' of 0025, and its
notices channel is 0025's, not one for collections alone.

## Decision

On the dashboard, a server's admins and moderators (decision 0025) may
do what `/collectionadmin` does: its actions on members (`entry`,
`member`) the moderators, which include the admins, and its catalog the
admins alone. For a member's entries:

- A moderator opens one member's column on the collections page for
  editing. Their changes show on the page as pending, and nothing is
  sent until they **Save**; **Discard** drops them.
- A Save applies the changes in one transaction, recording the
  moderator in `updated_by` on items marked obtained, then posts **one
  message** in the server's **notices channel** (decision 0025), pinging only that member, saying who
  changed what and how the member can undo it, as 0023's notices do.
- Taking a member out of a collection is a button with a confirmation,
  noticed in the same channel; a member no longer in the server is
  taken out without a notice (0023's exception).
- The notices channel is the server settings page's (decision 0025),
  chosen by admins. Until it's set, or where the bot can't view it or send
  there, or where the member (still in the server) can't view it, a
  Save is refused and nothing changes, as 0023 refuses a command.
- A Save that changes nothing (every change already so, or its items
  deleted meanwhile) writes nothing and posts nothing, and the page says
  so, as 0023's commands answer the moderator alone.

`/collectionadmin` doesn't change: each command still pings in its own
channel (0023).

**Why:**

Editing via dashboard should help those that are allowed to see the whole picture of what they're editing so that ideally mistakes aren't made compared to having to remember what to input as part of the slash command. In my experience some users are best interacting with a dashboard UI over slash commands in Discord. The same behavior of notifying the server member when an admin/moderator edits their data applies here as well for consistency and transparency. Changes wait for a save and members get one ping per save. This is in response to a case where a moderator fixing several collection items for the user won't ping that member just as many times. Pings go to a fixed notice channel. This is essentially to ensure as much from the bot side as it can to notify users when their data is affected. An edit ideally never goes by in silence. It's possible in the future that there may be requests from real users to allow the ability to choose which channel the notification goes through but for simplicity, one channel should do.

## Consequences

- Decision 0023 is superseded in part: for the dashboard, the notice
  goes to the notices channel, once per Save, rather than to a
  command's channel once per change. When this record is accepted,
  0023's status (and its row in the index) becomes "superseded in part
  by 0024 (on the dashboard, one notice per Save in the server's
  notices channel)". Its rules otherwise stand: the
  member alone is pinged (`allowedMentions` names only them), the check
  comes before the write, a server can't turn the notice off, and a
  notice Discord refuses leaves the change, with the moderator told
  (here, on the page) to let the member know.
- No schema change of its own: the notices channel is 0025's setting.
  A channel deleted later fails the bot's check at the next
  Save rather than being cleared by an event, so nothing writes behind
  the moderator's back; the setting names it as missing.
- Unlike 0023's interaction replies, which are webhooks, the notice is
  a message the bot sends itself, so it needs the bot's View Channel
  and Send Messages in the notices channel, checked at each Save with
  the bot's own permissions there.
- One message per Save names every change, so it can be long: past
  Discord's 2000 characters it names the first items and counts the
  rest ("and 12 more"), which the member sees in full on the page.
- The page shows no user IDs (decision 0021), so a Save names the
  member by their place in the page's members and when they joined;
  the bot refuses one that no longer matches (the member list changed
  meanwhile) and the page asks the moderator to look again.
- A moderator picks the column to edit by the name the page shows.
  A moderator sees usernames only if the owner allows it for Manage
  Server or their role (decision 0021, off by default), and two members may share a display name, so
  a moderator without usernames can't always tell two "Alex" columns
  apart. The edit pings the member it reaches, so a wrong pick shows at
  once and the member can say so; the owner can let moderators see
  usernames where that matters.
- The page's data tells a viewer whether they may edit, from the
  dashboard's 30 s answer; each Save checks the moderator afresh with
  Discord (decision 0012), as a member's own ticks are.
- Only the collection's members have a column, so the dashboard edits
  members who have joined; it never joins anyone. Recording an item for
  someone who hasn't joined stays `/collectionadmin entry add`'s.
- Pending changes live in the page: closing it before Saving loses
  them, so the page warns before it's left with changes unsaved. Live
  updates arriving meanwhile show under the pending changes; an item
  deleted meanwhile is skipped and counted, as with ticks.
- A Save is one request against the account's 30 a minute; one message
  per Save stays well under Discord's rate limits for a channel (from
  memory, not checked; discord.js waits out a limit rather than
  failing).
- The dashboard follows 0025's roles, not the command's own
  permissions: a role granted `/collectionadmin` in Server Settings →
  Integrations but not made a moderator or admin role can use the
  command (for `entry` and `member` only, once 0025's per-subcommand
  check is in) but not the dashboard's editing. 0025's settings page
  shows the gap the other way round.
- Not covered yet, as in 0023: notices for the catalog's actions that
  change many members' data at once (removing an item, deleting a
  collection). The dashboard does them without a notice, as the
  commands do, until the roadmap's Later item about them is decided.
