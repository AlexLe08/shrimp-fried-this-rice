# 0039: An account's reads counted apart from the requests that ask Discord

Status: Accepted · 2026-12-17; superseded in part by [0042](0042-trial-members-stream-opening-uncounted.md) (the trial members' stream)

## Context

The dashboard limits each signed-in account to 30 requests a minute,
whatever its sessions and addresses, and each visitor address to 60
(`src/dashboard/rateLimit.ts`). [0034](0034-threat-model-of-the-admin-and-moderator-tiers.md)
names those two caps as the mitigation of "denial of service through
fresh checks", and [0038](0038-remaining-pages-and-bare-address-in-app.md)
restates them, noting that an `/app` page costs at least two requests
where a Hono page cost one.

After P5 deployed (2026-12-17), the owner clicked down a server's pages
in the navigation, Minecraft servers to Settings and on, and was turned
away with "Too many requests". Each link is a full page load, and each
load asks for the navigation's summary and the page's own data: two
requests for most pages, three for FFXIV, four for Settings, about 18
for one pass down the list. A second pass within the minute passes 30.

Not every read costs the same. Most are answered from the member's
rights, kept 30 s and shared by concurrent requests (`access.ts`), so
reading more often asks Discord nothing more. Seven reads fetch the
member afresh on every load, for their own permissions (which channels
they may choose, which roles they may give): the notices channel, the
automations, the FFXIV follow-ups and Lodestone sections, the Hono
pairing form, and the opening of the automations' and the Lodestone
section's live streams, which 0020 left out of the account's count
(opening the 4 streams an account may hold, cancelling and opening
again, cost one fetch each time). Every write asks Discord afresh too
([0012](0012-dashboard-checks-server-access-itself.md)). Each such fetch goes to the
guild member route, in the bucket the bot's other calls for that server
share.

Options weighed:

| Option | What it does | Cost |
|---|---|---|
| Fold each page's reads together | Fewer requests per page (Settings to two, say) | Moves the point where clicking is refused rather than removing it; every page's route and client change |
| Raise the one per-account cap | Clicking works | Raises what asks Discord afresh with it, the threat 0034 caps at 30 |
| Count reads and writes apart | Reads 120, writes 30 | Leaves the seven reads that fetch the member under the read cap, quadrupling their Discord calls |
| **Count reads apart from what asks Discord** | Every read counts towards 120; every write, and each of the seven reads, also towards 30 | A route that fetches afresh has to say so (`asksDiscord`), which a test checks |

Considered after the first draft (the owner asked what else there was,
2026-12-18), and left for later:

| Option | What it does | Why not now |
|---|---|---|
| Client-side navigation in `/app` | Moving between a server's pages swaps the page in place, keeping the navigation's summary: one pass down the list from about 18 requests to about 11, and faster pages | Fixes the cause rather than the cap, with nothing changed on the bot, but a feature of its own (routing in `App.tsx`, the browser's history); on its own a quick third pass would still be refused, so it goes with this decision, not instead of it. On the roadmap's Later list |
| Counting at the Discord call | The budget is taken inside the fresh-fetch helpers (`freshMember`, `channelChoices`), not by a route's middleware: only real calls count, and there's no mark to forget | Refuses halfway through a handler, and the counter has to reach four modules; the mark and its test do the same job for now |
| A token bucket for each limit | A steady refill instead of a window that resets each minute, so a short burst isn't refused at second 50 when it would be at second 5 | Changes how every limit in `rateLimit.ts` behaves, not just this one; worth weighing if limits bite again |
| A few seconds' cache of the member for the seven reads | Reloading one of those pages within the cache costs Discord nothing (writes still ask afresh) | Its counted requests stay the same, so it wouldn't have prevented the owner's 429; it only saves Discord calls, which the 30 already bounds, at the price of a channel or role picker up to that old, against 0012's "fresh" |
| Caching the navigation's summary in the browser | No summary request after the first page | Every bot answer is `no-store` because it names the signed-in user; ruled out |

## Decision

Each account gets two budgets a minute. Every signed-in read counts
towards **120**. Every write, and every read that fetches the member
afresh (marked with the `asksDiscord` middleware in
`src/dashboard/app.ts`), counts towards **30**, so what asks Discord stays
at 0034's cap. Each visitor address may send **240** requests a minute
(was 60), above one account's two budgets together, so several people
behind one address keep theirs. Opening a collection's live stream,
which asks Discord nothing, still counts towards neither account budget
(0020), so ticks' reconnects stay free; opening the automations' or the
Lodestone section's counts towards the 30, and still not the 120. This
supersedes the rate-limit figures in 0034's threat model and 0038's
Consequences, 0020's note that writes might get an allowance of their
own, and 0020's leaving those two streams' openings uncounted.

**Why:** Raising the one limit would also have raised the calls the bot makes to Discord, which the 30-a-minute cap protects. The seven marked routes and their test are acceptable at this time for this number of pages. And with one of my servers having up to 2000 members, it's important to me to put more attention on these calls.

## Threat model

| Threat | Mitigation | Residual risk |
|---|---|---|
| Denial of service through fresh checks (0034's row) | Every write and every `asksDiscord` read counts towards 30 a minute per account; a test refuses each of the seven reads past that | A test loads every `GET` route under a server, with a bridge and a collection in place, and fails if one fetches the member beyond the guard's 30 s answer without being one of the marked seven; a fetch only some other state reaches would still slip past it |
| Denial of service through cached reads | 120 a minute per account, 240 per address; each answered from the 30 s rights and the database | Four times the database reads an account could cause before; small next to SQLite's speed, still one process |
| Many accounts behind one address | 240 a minute per address, before any account is looked up | One address with two busy accounts can use all of it; a third is turned away for the minute |

## Consequences

- Clicking through a server's pages several times a minute works: two
  passes are about 36 reads and 8 Discord checks.
- A route that fetches the member afresh on a read has to add
  `asksDiscord`. `test/dashboard/servers.test.ts` names the seven there
  are, refuses each past the 30, and fails when any other `GET` route
  fetches the member, so a new one can't be left out unnoticed.
- `asksDiscord` runs before the handler, so a load that ends up not
  asking Discord (the pairing form with pairing off or at the bridge
  limit, the Lodestone section a moderator may not see) still counts:
  conservative, and simpler than counting inside each handler.
- A reconnecting automations or Lodestone page spends a few of the 30
  a minute on reopening its stream.
- The counters are in memory, as before: a restart clears them, and
  they hold for one process only.
- A collection's ticks (12 batches a minute at most, `web/src/ticks.ts`)
  share the 30 with the account's other writes and Discord-asking
  reads, as before they shared the one 30.
- Revisit when a page loads more than four reads; when the dashboard
  runs as more than one process; when a read starts fetching from
  Discord on every load without `asksDiscord`; or when Discord answers
  the bot 429 on the guild member route.
