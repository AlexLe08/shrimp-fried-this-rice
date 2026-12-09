# 0023: A moderator's change to a member's collection pings that member, in a channel they can see

Status: Accepted · 2026-12-06; superseded in part by [0024](0024-dashboard-moderator-edits-saved-and-noticed-once.md) (on the dashboard, one notice per Save in the server's notices channel)

## Context

`/collectionadmin` (B4) lets a moderator change another member's part in
a collection: `entry add` and `entry remove` mark an item obtained or
not for them, and `member remove` takes them out of a collection with
their entries. Each replies only to the moderator (ephemeral, with
mentions turned off), so the member isn't told. Both `entry` commands
also join a member who never joined the collection themselves, as
`markObtained` and `markMissing` join whoever they record; `entry
remove` does it silently, replying that the member "already didn't
have" the item. `member remove` asks the moderator to confirm first,
with a button on its private reply.

Members otherwise take part by their own act: `/collection join`, `add`
or `remove`, and, from B6f, the collections page's "Join this
collection" button before any tick (the owner's call, 2026-12-06).

The owner's calls of 2026-12-06: moderators keep entering items for any
member of the server, joined or not, and `member remove` stays; but
each use that changes something tells the member, by a message in the
server that pings them, so the change is acknowledged in the open and
the member can correct a moderator who got it wrong.

Where the message goes, weighed with the owner:

| Place | Cost |
|---|---|
| **The reply to the command, in its channel, refused where the member can't see it** | A moderator can't make the change from a channel the member can't view |
| A notices channel set per server | A setting, a migration and setup, and no answer before it's set |
| A DM to the member | Not in the server; fails for members whose DMs are closed |

A mention in a channel the member can't view would be no notice at all.
Discord's docs (read 2026-12-06) don't say whether it notifies them;
that it doesn't is from memory.

## Decision

`/collectionadmin entry add`, `entry remove` and `member remove`, when
they change something, reply in the open in the channel where the
moderator ran them, mentioning only the member concerned, saying who
changed what and how the member can undo it. If the member can't view
that channel, the command changes nothing and tells the moderator,
privately, to run it where the member can see it. A command that
changes nothing (the member already had the item, say) replies to the
moderator alone, as now. So does `member remove` for a member who is
no longer in the server. A server can't turn the notice off.

**Why:**

Actions pertaining to the server member should at least notify them of any changes. This set of moderator actions is more to do with data accuracy so there is a stake for members involved to be aware. This method of notification being set with no toggle to turn off also helps show signs of moderators going rogue or changing an entry for an incorrect member on the server.

## Consequences

- `entry add` joining a member counts as a change, so it pings them;
  `entry remove` no longer joins a member who isn't in the collection,
  as there's nothing to undo, so no row is written without a notice.
- The check comes before the write, so a refused command leaves no
  trace; for `member remove`, before its confirmation, from the
  command's own interaction. Its notice is then an open follow-up to
  the button's interaction, as the confirmation it updates is private.
- The notice follows the write, as it says what changed. If Discord
  refuses it (an expired interaction, a webhook error), the change
  stands and the moderator is told privately that the member wasn't,
  so they can tell them.
- The member's permissions in the channel come with the interaction: Discord's member object has "total permissions of the
  member in the channel, including overwrites, returned when in the
  interaction object" (read 2026-12-06), though the docs don't say in
  so many words that a member picked in an option carries them; tried
  on the dev bot first, else worked out from the channel's overwrites
  and the member's roles.
- An interaction's reply is a webhook ("Interactions--both receiving
  and responding--are webhooks under the hood"), so the notice doesn't
  depend on the bot's Send Messages in that channel; the docs state no
  permission for it. Also tried on the dev bot.
- `allowedMentions` names only the member: the moderator is named in
  the text but not pinged, nor anyone else an item's name might
  mention.
- `member remove` is mostly for members who left the server, who can't
  view any channel, so the rule alone would refuse them everywhere and
  their entries could never go. The one exception (the owner's call,
  2026-12-06): a member no longer in the server is removed with a
  private reply to the moderator, as now, as there's no one to tell.
  A member still in the server who can't see the channel is refused as
  above.
- The notice shows a change; it doesn't prevent one. It's the only
  record of `entry remove` and `member remove`, which leave no row
  (`entry add` records the moderator in `updated_by`), so a moderator
  who can delete messages and deletes the notice leaves none. Whether
  the member's ping survives the message's deletion is from memory,
  not checked.
- Not covered yet: other moderator actions that change members' data
  without telling them. `/collectionadmin item remove` deletes every
  member's entry for an item, `/collectionadmin delete` a collection
  with everyone's entries, and the dashboard's bridge links page
  removes a member's Minecraft link. Each affects many members at once
  or isn't a collection's, so each needs its own answer (a notice per
  member, one notice naming them, or none); the roadmap's Later list
  has them.
- A run of entries for one member is a ping each. If that proves noisy,
  a batch form is a later change.
- `/collection join`'s role doesn't change: it remains how a member
  takes part without ticking anything. The page's Join button calls a
  route that does the same.
