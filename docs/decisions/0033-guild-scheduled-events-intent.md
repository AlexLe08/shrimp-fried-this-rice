# 0033: The bot requests the Guild Scheduled Events intent, for deleted events

Status: Accepted · 2026-12-14

## Context

The bot makes Discord scheduled events from Lodestone posts: maintenance
events (C3, [decision 0031](0031-lodestone-news-from-an-outside-service.md)),
events members make from a post's Create event button (C4), and, in
`auto` mode, events it makes from the times in a post (C5b,
[decision 0032](0032-announcement-times-read-from-the-official-feed.md)).
Each is a row in `news_events`, marked `dismissed` once it's gone, so a
maintenance follow-up never makes it again and the FFXIV page can count
the `auto` events members removed, the evidence Track C asks for in
deciding whether to stay on `auto`.

Until now the bot learned an event was gone only when it next touched
it: a maintenance follow-up's edit, or a press of a post's buttons
answered by Discord's "unknown event". An `auto` event a moderator
deleted in Discord's own interface counted as removed only once someone
pressed Fix times or Remove event on its post, which may be never, and
its post kept those buttons. The bot asks for `Guilds`,
`GuildExpressions`, `GuildMessages`, `MessageContent` and `GuildMembers`
(`src/core/clientOptions.ts`; [decision 0027](0027-server-members-intent.md)),
none of which brings event deletions.

`GUILD_SCHEDULED_EVENT_DELETE` arrives with the **Guild Scheduled
Events** intent (`1 << 16`), with the create, update and user add and
remove events. It is a standard intent, not privileged: no Developer
Portal switch, no verification approval (checked 2026-12-14,
[Discord: Gateway](https://docs.discord.com/developers/events/gateway)).
Its payload is the whole event, its `id` and `guild_id` among it.
discord.js emits `guildScheduledEventDelete` only for an event it has
cached unless `Partials.GuildScheduledEvent` is on (checked in the
installed discord.js, `src/client/actions/GuildScheduledEventDelete.js`
and `Action.js`), and then as a partial with only its `id` and server,
which is all the bot needs; with the intent, each server's events are
cached as it connects, and the partial covers any it hasn't.

## Decision

The bot requests `GuildScheduledEvents` with `Partials.GuildScheduledEvent`,
and `ffxiv/events/guildScheduledEventDelete.ts` marks the bot's event
dismissed when Discord says it was deleted before it ended, whoever
deleted it.

**Why:** Simple solution for this feature. Consequences are acceptable for this scope. Deleted events should count as removed when they're deleted, not when someone next presses a button, since those counts decide whether auto stays on.

## Consequences

- An `auto` event deleted in Discord counts as removed on the FFXIV page
  at once, and a maintenance event deleted there is never remade, even
  before its next follow-up. Its post's Fix times and Remove event,
  pressed later, put the Create event button back.
- One deleted while the bot is down (a deploy's restart) is missed by
  the gateway, which doesn't replay; it's found as before, when a button
  or a follow-up next touches it.
- A deletion after the event's end isn't counted: if Discord tidies
  away finished events, that is no member removing one (not seen live;
  a guard).
- `guild.scheduledEvents.fetch(id)`, which the post's buttons use to
  find an event deleted in Discord, now answers from discord.js's cache,
  which the gateway keeps current, rather than asking Discord. It was
  wrong before: an event the bot made since its last restart stayed in
  the cache after a deletion in Discord, so the buttons never found it
  gone.
- No switch to turn on: the production and local-dev applications need
  nothing, and the deploy needs no step.
- The bot now receives every server's event creates, updates and RSVPs,
  and discord.js caches its servers' events: few (Discord allows 100
  scheduled or active a server) and small.
- Edits made in Discord (an `auto` event's times moved there, rather than
  with Fix times) aren't counted as corrections: the update event doesn't
  say who made the change, and the bot's own edits send it too. Revisit
  if the counts seem to miss corrections.
