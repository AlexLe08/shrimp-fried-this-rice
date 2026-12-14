# 0032: Announcement events from times read in the official Lodestone feed

Status: Proposed · 2026-12-13

## Context

Track C's `auto` mode
([`minecraft-ff14-features.md`](../plans/minecraft-ff14-features.md#events-for-other-announcements))
has the bot make a Discord scheduled event from a dated announcement (a
season, a broadcast, a seasonal event) by reading the times in the post,
and fall back to C4's Create event button where it isn't confident. Two
things stood in the way:

- **Where the post's text comes from.** Lodestone News, the bot's one
  outside source ([0031](0031-lodestone-news-from-an-outside-service.md)),
  gives a title and a short description, not the post. C0 (#199) found
  the bodies in Square Enix's own Atom feeds, one per locale for topics
  and one for the other news (not the developers' blog), each listing
  the newest 20 posts with the whole post as HTML, at the same URL as
  Lodestone News's item. 0031 names these feeds as the fallback source
  and notes the bot has no XML parser without a new dependency, which is
  the owner's call (AGENTS.md).

  | How to read the feed | Cost |
  |---|---|
  | **A few regular expressions** over each `<entry>`: its alternate link and `<content>` | Not a general XML parser; relies on the feed staying flat and generated. An entry it can't read leaves the post its button. |
  | An XML parser as a new runtime dependency | A dependency for two fields of one generated file |
  | Scraping each post's page | Breaks when the page's layout changes; a request per post |

- **How sure a reading must be.** The NA and EU topics saved (C0's
  2026-12-12 NA fixture, and EU's saved 2026-12-13 for C5a) write their
  times as "Friday, December 4, 2026 at 3:00 a.m. (PST)" and "Friday,
  4 December 2026 at 11:00 (GMT) / 22:00 (AEDT)", but also give several
  unrelated times in one post (a season ending, the next starting),
  times written before their date (ticket sales in four zones), edit
  notes with their own time, and often no time at all (a teaser linking
  a special site). A wrong event costs members more than a button.

C5a built the reader and the times' reader, with nothing calling them;
C5b wires them into the poller (`docs/plans/ffxiv-page.md`).

## Decision

In `auto` mode, the bot reads a dated announcement's body from Square
Enix's Atom feed for its locale (`na` or `eu`), with regular expressions
rather than a new dependency, asking for a feed only when a server in
`auto` is owed such a post, at most once per feed per read. It makes the
event itself only when the body gives one time or one range, each with a
date, a time and a zone it knows, nothing in the post contradicts it,
and the start is to come within 120 days; otherwise the post keeps its
Create event button.

**Why:** Having the source be Square Enix's official Atom feed is assuring. Using regular expressions over a new dependency since this usage only lives with this Lodestone feature. If this bot ever grows to include more features that need parsing capabilities, then it could be worth evaluating use of an XML parser or another appropriate option. For announcements besides maintenance posts, checking that the body only gives one time or range is an acceptable scope at this time of development.

## Consequences

- A second outside host, Square Enix's own site: at most two more
  requests per locale every 10 minutes (four in all, `na` and `eu`), and
  usually none, as dated announcements come a few times a month. Still
  outbound only.
- Many dated posts still get the button: of the 20 topics saved, 5 are
  read (the same moments in NA and EU), and notices, which write dates
  as "Dec. 8, 2026 8:00 p.m.", none yet. `auto` is a convenience on top
  of `manual`, never a loss of the button.
- If Square Enix changes the feed's shape, the reader finds no entries
  and says so in the log, and every post keeps its button until the
  reader is fixed.
- The times' reader is English only, like the button's title patterns;
  other regions get neither.
- Revisit if the counts C5b shows on the page (events corrected or
  removed) say the readings are wrong often, if a feed change breaks the
  reader more than once, or if more of the button's posts turn out to
  have times the reader could learn.
