# 0042: Opening the trial members' stream counted towards neither account budget

Status: Accepted · 2026-12-23

## Context

[0039](0039-account-reads-counted-apart-from-discord-checks.md) gives
each dashboard account two budgets a minute: 120 for every signed-in
read, and 30 for writes and the reads that fetch the member afresh
(`asksDiscord`). It names three live streams
([0020](0020-live-updates-over-server-sent-events.md)):

- Opening a collection's stream counts towards neither budget, so a
  page's reconnects after a deploy stay free.
- Opening the automations' or the Lodestone section's stream counts
  towards the 30, as each fetches the member, "and still not the 120".

The code didn't match the 0039 record. `dashboard/app.ts` left a stream's
opening out of the 120 by a pattern that matched only a collection's
`/events`. So the automations and Lodestone openings counted towards both
budgets, and each reconnect spent one of the 120 (found by the refactor
review, task 1.2 of
[`plans/refactor-after-ffxiv-page.md`](../plans/refactor-after-ffxiv-page.md)).

The FFXIV page's trial members' stream (#254,
`GET /api/servers/:guildId/ffxiv/trial-members/events`, moderators) came
after 0039, which doesn't name it. Its opening therefore counted towards
the 120, as 0039's "every signed-in read" has it.

Like a collection's stream, it doesn't fetch the member afresh:

- Its guard uses the 30 s rights.
- Its recheck uses the session and the 30 s rights.
- Its data comes from the database, plus the names of the members who
  added the entries, through `core/memberNames.ts`.

That name lookup is the same one a collection's stream makes. It's
shared by the whole bot, keeps each answer for 10 minutes, and asks
Discord at most 20 times a minute.

Options:

| Option | What it costs |
| --- | --- |
| Count it towards the 120 (as built) | Each reconnect spends a read, unlike the collection stream it resembles |
| Count it towards the 30 | Treats it as fetching the member, which it doesn't |
| **Count it towards neither, as a collection's** | It relies on the caps on open streams and on `memberNames`' own budget, as the collection stream already does |

## Decision

Opening the trial members' stream counts towards neither of an account's
budgets, as opening a collection's does. The stream routes left out of the
120 are named one by one (`STREAM_ROUTES` in `dashboard/app.ts`), not
matched by a pattern. That restores 0039 for the automations and
Lodestone streams, which still count towards the 30 through
`asksDiscord`. This supersedes, for this one route, 0039's rule that every
signed-in read counts towards the 120.

**Why:** Two streams doing the same thing should be treated the same way. At this scale I think one account reopening the stream up to 240 times a minute per address is small enough for the current servers and once it starts expanding in use. If performance takes a noticeable hit, then my mind may need to change.

## Threat model

The asset is the bot's one process and its calls to Discord. The actor is
a signed-in moderator, or a script holding their session cookie, opening
and cancelling the stream in a loop.

- **Standard pieces:** Discord's OAuth for sign-in, and Cloudflare's TLS
  in front of the tunnel.
- **Custom pieces:**
  - `LiveStreams`' caps: 4 open streams per account, 100 in all.
  - The per-address limit: 240 a minute, which still counts every
    opening.
  - `memberNames`' budget: 20 requests a minute bot-wide, answers kept 10
    minutes.
  - The `STREAM_ROUTES` list and its test.

| Threat | Mitigation in the code | Residual risk |
| --- | --- | --- |
| Denial of service by reopening the stream | 4 open streams per account and 100 in all; each address 240 requests a minute, openings included; each opening reads the database and the names' cache | An account can open and cancel up to 240 times a minute from one address, each a database read; small next to SQLite's speed, still one process. Across several addresses, an account's openings have no count limit, only the 4 streams it may hold open at a time |
| Calls to Discord through the names | `memberNames` asks at most 20 times a minute for the whole bot and keeps answers 10 minutes, so reopening asks again only for names it doesn't hold | A server whose entries were added by many members past the cache fills in over a few minutes, as a large collection does |
| A later read left uncounted by accident | Routes named one by one, typed against `ROUTE_ACCESS`'s keys; a test requires the list to be exactly the `GET …/events` routes there | A stream route not ending in `/events` would need adding by hand; until then it counts, which is the safe side |

## Consequences

- A page reconnecting its trial members' stream after a deploy spends
  none of the account's 120. The same now holds for the automations and
  the Lodestone section, as 0039 said; those still spend one of the 30
  each.
- A new stream counts towards the 120 until it's added to
  `STREAM_ROUTES`. A test fails when a `GET …/events` route is in
  `ROUTE_ACCESS` but not in the list, so adding one isn't forgotten.
- The counters and the caps are in memory, as before: they hold for one
  process only, and a restart clears them.
- Revisit when: a stream starts fetching the member afresh as it opens;
  `memberNames`' budget is raised or shared differently; the dashboard
  runs as more than one process; or the per-account stream cap is raised
  past 4.
