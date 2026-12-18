# 0020: The dashboard's pages get live updates from the bot over server-sent events

Status: Accepted · 2026-12-04; superseded in part by [0039](0039-account-reads-counted-apart-from-discord-checks.md) (the dashboard's rate-limit figures)

## Context

The collections page (B6, [0019](0019-dashboard-pages-in-react-at-app.md))
shows every member's progress on a collection, and the owner wants it to
change while it's open: a member's `/collection add` in Discord, or
another member's ticks on the page, appear without a reload. The owner
expects other pages to show live values later (a Minecraft server's
state, a reminder's next send).

The dashboard runs in the bot process
([0009](0009-dashboard-on-hono.md)), so it can learn of a change the
moment a command or a page makes it, with no second process to tell.
Changes go one way, from the bot to open pages: a page's own changes are
ordinary requests.

Options, weighed with the owner on 2026-12-04:

| Option | What it is | Cost |
|---|---|---|
| Polling | The page asks again every few seconds | Late by the interval, and a request per open page each time, against the account's rate limit (30 a minute, `src/dashboard/rateLimit.ts`) |
| **Server-sent events** | One long response the bot writes events into; the browser's `EventSource` reads it and reconnects by itself | One way only; one open connection per open page |
| WebSockets | A connection both ends send on | Two-way, which nothing needs; the `ws` package, which 0009 chose not to add |

What's known, read 2026-12-04:

- Hono has the helper: `streamSSE` in `hono/streaming` (in the
  installed `hono`'s types).
- Cloudflare gives up on a proxied response after 125 s without one
  (error 524, "Proxy Read Timeout"), and the tunnel's own limits apply
  too, the shorter winning. Whether a response still streaming counts
  as answered, and whether Cloudflare or `cloudflared` hold back
  `text/event-stream` instead of passing each event on, the docs don't
  say.
- WebSockets work on every Cloudflare plan, which would be the way out
  if streaming fails through the tunnel.

## Decision

A page that shows live values opens one server-sent events stream from
the bot, under `/api/` like its data, and the bot writes an event into
it when something the page shows changes. The page changes things with
ordinary requests. In the bot, an area tells one in-process notifier
what it changed (a collection, say) after the write, from a command or
a page alike, and each open stream that shows it is told.

**Why:**

Live data is typically helpful for users of this bot. From Minecraft server status to the potential for collection data to be simultaneously updated, this will provide accurate feedback to users to better shape their decisions. Better than a constant polling for now with the current scale. As the bot scales larger with more users, will need to revisit this on the potential for multiple N open streams resulting in N fetches at once, an easy start to a performance drop.

## Consequences

- Each stream is for one viewer, and what it sends is worked out for
  that viewer: a page whose data depends on the viewer's rights (members'
  usernames, [0021](0021-who-sees-usernames-on-the-collections-page.md))
  gets the same filtering over the stream as from its data route. A
  stream re-checks the viewer's rights (the 30 s answer of
  [0012](0012-dashboard-checks-server-access-itself.md)) once a
  minute, on a timer of its own started at a random offset, not on each
  event. It ends when they're gone, or when its session does (log-out
  or expiry), checked the same way, so a page left open on a shared
  machine stops showing anything once its user has logged out.
- A re-check past the cached answer's 30 s is a member fetch on the
  REST queue the reminders share. On their own timers, N open streams
  make at most N fetches a minute, spread across it, however many
  events a busy collection sends; checked on each event instead, one
  change could start N at once. As the owner's Why says, N is the
  figure to watch as the bot grows.
- The bot writes a comment line every 25 s, so the stream is never
  silent for Cloudflare's 125 s. If the first deploy shows Cloudflare
  cutting streams anyway, the bot ends each one after about 100 s and
  `EventSource` reconnects by itself. On every reconnect the page loads
  its data afresh rather than replaying missed events, so a restart, a
  deploy or a dropped connection can't leave it wrong for long.
- An open stream is a request under way, like a helper's held poll:
  `stopDashboard` ends the streams before closing the server, or each
  would hold the shutdown's 2 s grace. CLAUDE.md's shutdown rule and the
  README's note change with it. Before ending them, the bot sends each
  a `restarting` event, so the page says "The bot is restarting"
  rather than showing an error, and each stream's `retry` delay is a
  few seconds, varied per stream, so the pages don't all reconnect in
  the same instant after a deploy. Whether Node's server timeouts
  (`requestTimeout`, `headersTimeout`) cut a long response is checked
  when it's built.
- Open streams are capped per account (a few) and in all, so a tab
  reopened in a loop can't hold the bot's connections. Opening one
  doesn't count against the account's per-minute limit, the cap
  standing in for it, so reconnects don't use up what ticks need; the
  per-address limit still counts it.
- Writes stay thin and synchronous: the notifier only tells streams,
  which read the database again for what to send. Nothing is queued per
  stream, so a slow browser can't build up memory in the bot.
- The per-account limit (30 requests a minute) still counts the rest:
  the reload after each reconnect, and every change sent. So a page
  changing many values (ticking items) sends them in batches, at most
  one every 5 s (12 a minute), leaving room for reloads and a second
  tab. If that proves tight, the `/api/` writes get an allowance of
  their own.
- The page shows when its stream is down ("reconnecting"), so a member
  can tell a quiet page from a stale one. If its stream fails several
  times running, the page falls back to loading its data every 30 s (2
  requests a minute), says it isn't live, and tries the stream again
  now and then.
- Tried after the first deploy that streams, as there's no development
  hostname: an event arrives at once through Cloudflare, and a stream
  outlives 125 s with its comments. If Cloudflare holds events back for
  good, the 30 s fallback carries the pages, and a new record weighs
  WebSockets. Tried on 2026-12-05 after B6d's deploy, with `curl -N`: an
  event arrived through Cloudflare, and a stream stayed open for over an
  hour.

## Sources

Read 2026-12-04.

- Cloudflare: [error 524](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/),
  [connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/),
  [WebSockets](https://developers.cloudflare.com/network/websockets/),
  [Tunnel](https://developers.cloudflare.com/tunnel/)
- Hono: `streamSSE`, in `node_modules/hono/dist/types/helper/streaming/sse.d.ts`
  (hono 4.13)
