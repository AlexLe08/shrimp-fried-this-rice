# 0031: Lodestone news read from an outside service, and Discord scheduled events made from it

Status: Accepted · 2026-12-13

## Context

Until now the bot has only talked to Discord: everything it posts comes
from its own database (reminders, follow-ups, automations) or from the
Minecraft helpers, which send to the bot rather than the bot reaching out
([0005](0005-minecraft-bridge-webhook-helper.md),
[0015](0015-helper-reports-server-state-to-the-bot.md)). Track C of
[`minecraft-ff14-features.md`](../plans/minecraft-ff14-features.md#track-c-lodestone-news-and-scheduled-events)
needs two firsts, and planned this record for C2:

- **Reading an outside service on a timer.** Square Enix offers no API
  for the Lodestone. C0 (#199) compared the sources:

  | Source | What it gives | Cost |
  |---|---|---|
  | **Lodestone News** (`lodestonenews.com`, community-run) | JSON, all six categories of a locale in one request, maintenance windows as times (`na`, `eu`, mostly `de`) | Run by one person, with no promise of uptime; non-commercial use only, attribution appreciated; refreshed every 10 minutes; missed one notice of 20 the official feed had |
  | The official Atom feeds | Square Enix's own, every locale, each post's whole body | No maintenance times; XML, which the bot has no parser for without a new dependency (the owner's call); no developers' blog |
  | Scraping the Lodestone's pages | Everything | Breaks when the layout changes |

  The owner's calls on C0 (in [`ffxiv-page.md`](../plans/ffxiv-page.md#the-owners-calls-on-c0-2026-12-12)):
  Lodestone News as the source, a post it misses accepted for now, "via
  Lodestone News" in each post, one request per locale in use every 10
  minutes.
- **Creating Discord scheduled events** (C3), for maintenance windows:
  the bot would need Create Events, and keeps state across posts (a
  follow-up edits its event; one a human deleted is never recreated).
  Discord's limits (100 scheduled or active events a server, an external
  event's end time required) are in Track C, checked 2026-11-20.

C1 (#200) built the client behind a `NewsSource` interface; C2 adds the
poller, as one of the scheduler's checks, and the tables.

## Decision

The bot reads Lodestone news from Lodestone News, once per locale some
server follows, every 10 minutes (3 minutes after the service's own
refresh), behind an interface a second source can be added to, and posts
each new item to the servers following its category. For maintenance
posts with usable times (`na` and `eu`), it creates and edits Discord
scheduled events (C3), as Track C's rules have it.

**Why:** As a longtime FFXIV player, I've been wanting to post Lodestone maintenances as Discord event equivalents so that my members can easily be reminded of maintenance times from there rather than having to navigate to the Lodestone site to find it. A Discord event would simply show that there's a maintenance and when, not much detail is needed otherwise for such a notice.

## Consequences

- The VM now makes outbound HTTPS requests to a third party, at most 5
  every 10 minutes whatever the number of servers. Still outbound only:
  no port opens.
- Lodestone news depends on one person's free service. When it's down
  or answers nonsense, the poller logs it and tries again at the next
  read; posts that appeared meanwhile are caught up if the gap is under
  a day, and recorded without posting past that, so an outage never ends
  in a flood. If it closes, the Atom feeds are the fallback behind the
  same interface, without maintenance times (and so without events)
  unless times are read from post bodies.
- Its terms rule out commercial use: a paid tier of the bot would need
  another source or the service's permission.
- What the service sends goes into embeds, so the client keeps only
  `https` links and well-formed items, and the posts allow no mention
  but the server's chosen role.
- Scheduled events (C3) add Create Events to the invite permissions and
  a table of events the bot made, and take slots from a server's 100
  scheduled or active events. Few, and briefly: an event stops counting
  once its window ends, and NA's last 20 maintenance posts (2026-10-21 to
  2026-12-08) never had more than three windows open at once, follow-ups
  sharing their maintenance's event. They're opt-in too: off until an
  admin turns them on in the FFXIV page's Lodestone section, where they
  also choose which kinds of maintenance get one (All Worlds, their data
  center, the Lodestone, the companion app, the Mog Station, and so on).
  Every maintenance post is still sent, whichever kinds they choose, and
  a server already at 100 gets the post without its event.
- Making those events stays in Lodestone, not in an automation
  ([0028](0028-automations-as-a-typed-json-spec.md)): a follow-up post edits
  its maintenance's event and one a human deleted is never made again,
  state only Lodestone keeps, and a server gets events without setting
  up automations. Automations hear of each post through `newsEvents.ts`
  and may later start their own runs from it
  ([0030](0030-an-ffxiv-page-with-lodestone-on-the-dashboard.md)), without taking
  these events over.
- Revisit if Lodestone News misses posts often (the Atom feed as a
  second source), changes its terms, or Square Enix offers an API.
