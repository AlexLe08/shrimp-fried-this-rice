# 0040: Threat model and limits of the Guild Scheduled Events intent

Status: Accepted · 2026-12-22

## Context

[0033](0033-guild-scheduled-events-intent.md) (#213, merged 2026-12-14)
added the **Guild Scheduled Events** intent and
`Partials.GuildScheduledEvent` (`src/core/clientOptions.ts`), so that an
event the bot made from a Lodestone post and then deleted in Discord is
marked `dismissed` at once (`src/ffxiv/events/guildScheduledEventDelete.ts`,
`dismissDeletedNewsEvent` in `src/ffxiv/lodestone/storage.ts`).

The next day, [0037](0037-prs-sized-by-what-can-ship.md) made a change
to the bot's Discord permissions or intents link a record whose
**Threat model** covers it, and every new record end with a **Revisit
when** line. 0033 came just before that rule and has neither: its
Consequences name its limits, and one trigger ("Revisit if the counts
seem to miss corrections"), but no threat model, and none of
[0034](0034-threat-model-of-the-admin-and-moderator-tiers.md) to
[0036](0036-threat-model-of-the-lodestone-sources.md) mentions the
intent. The weekly status report for 2026-12-14 to 12-20 found the gap.
Accepted records aren't rewritten (`docs/decisions/README.md`), so this
is a companion, as 0034 to 0036 are.

What the intent brings, from 0033 (checked against Discord's gateway
docs on 2026-12-14): a standard intent, not privileged, carrying the
create, update and delete of every scheduled event in every server the
bot is in, and each member's RSVP added or removed. The bot handles
only the delete. discord.js caches each server's events as it connects
and keeps them current from the gateway, and `guild.scheduledEvents.fetch(id)`
in `eventButton.ts` now answers from that cache.

## Decision

The intent stays as 0033 has it. What it brings is treated as Discord's
word, carried by the gateway, and acted on only for rows the bot itself
made, as the threat model below has it.

**Why:** Discord's own permissions already decide who can delete the bot's events: only someone with Manage Events, who could delete them before the intent too. The intent just lets the bot notice right away. The bot stores, logs and reads none of the extra data it now receives, so there's no new member data to protect. The auto removal count is one piece of evidence for keeping auto on, not a switch, so a skewed count can't cause harm by itself. The Create event gap is narrow but real, so I'll fix it in the next PR rather than leave it.

## Threat model

**Assets:** the `news_events` rows, whose `dismissed` flag decides
whether a maintenance event is ever made again (C3) and feeds the
FFXIV page's count of `auto` events members removed, the evidence for
keeping `auto` on (C5b); members' own events (names, descriptions,
creators) and their RSVPs, for every server the bot is in;
the bot's memory (one process for the bot, the dashboard and the
scheduler).

**Actors and trust boundaries:**

- Discord's gateway: trusted, reached over TLS and authenticated with
  the bot's token by discord.js; the same boundary as every other
  intent.
- Members who can delete an event the bot made: in Discord's model,
  those with Manage Events (not re-checked for this record). They could
  delete it before this intent too; the intent only makes the bot
  notice at once.
- Members who create, edit or RSVP to their own events: the bot now
  receives all of it and stores or logs none (discord.js caches the
  events themselves in memory).

Standard tools carry it all: Discord's gateway and its permission
checks on who may delete an event, discord.js's intent, partial and
cache handling, and a parameterised SQLite `UPDATE`. The custom piece is
one handler and one query: `dismissDeletedNewsEvent(guildId, eventId, now)`.

| Threat | Mitigation in the code | Residual risk |
| --- | --- | --- |
| A forged or replayed deletion | Gateway events arrive only over discord.js's authenticated, TLS connection; nothing else calls the handler | None beyond trusting Discord, as every intent does |
| A deletion in one server marks another server's row | The `UPDATE` matches `guild_id` and `event_id` together; the handler passes the event's own `guildId` | None found |
| Someone else's event marked as the bot's | Only rows in `news_events` match, which the bot writes when it makes an event; any other event changes nothing, and the page isn't told (`told(…, changed)` only when a row changed) | None found |
| A member skews `auto`'s removal count by deleting its events | Deleting the bot's event needs Discord's own permission (Manage Events); a deletion after the event's end isn't counted (`ends_at > now`) | The count can't tell a mistaken event removed from one removed to make `auto` look bad, and doesn't say who deleted it (the audit log isn't read). Anyone with Manage Events (or Administrator) could make `auto` look worse than it is |
| A maintenance event suppressed for good | Only a deletion before the event's end marks it dismissed | One who deletes a maintenance event stops the bot remaking it, as a follow-up finding it deleted already did (`maintenanceEvents.ts`); the intent only makes it immediate |
| Members' RSVPs collected | No handler for RSVP adds or removes (only `guildScheduledEventDelete` under `src/*/events/`); nothing stores or logs them | discord.js receives them in memory; a future handler would need its own record, as RSVPs say who plans to attend what |
| A flood of event creates, updates or deletes | Discord caps a server at 100 scheduled or active events and rate-limits members; each deletion runs one `UPDATE` matched on server and event, and nothing else | Every server's event traffic reaches the one process; not measured |
| Buttons misled by a stale cache | The cache is rebuilt from each server's state on connect, and kept current by the gateway since | An event deleted during a resume gap that Discord didn't replay (not seen; replay not checked): Fix times and Remove event still find out when Discord refuses their change, but Create event, whose check answers from the cache (`eventButton.ts`), would say the post already has an event and show a dead link until the bot restarts, and the event would never count as removed |

## Consequences

- Nothing in the code changes here. The one gap the table finds, Create
  event trusting a cache that missed a deletion, is narrow (a missed
  gateway event) and will be fixed in the next PR.
- The `auto` removal count is evidence from anyone with Manage Events,
  not from members at large: it can't separate a mistaken event from a
  deliberate removal, and it is one input to keeping `auto` on, not
  proof.
- Deletions while the bot is down (each deploy's restart) are missed by
  the gateway and found only when a button or a follow-up next touches
  them, which may be never (0033's Context): the count can miss those,
  not just lag.
- The bot keeps every server's scheduled events in memory: at most 100 a
  server, small objects, so it scales with the number of servers, in one
  process.
- RSVPs reach the process but are never read: adding a handler for them,
  or for creates and updates, is a new decision.
- Revisit when: a handler for RSVPs, or for event creates or updates,
  is added; the `auto` removal count is used to switch `auto` off on its
  own; the bot is in enough servers that its event cache or gateway
  traffic shows in memory or CPU; or Discord makes the intent privileged
  or changes who may delete an event.
