# 0039: An account's reads counted apart from the requests that ask Discord

Status: Accepted · 2026-12-17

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
| **Count reads apart from what asks Discord** | Every read counts towards 120; every write, and each of the seven reads, also towards 30 | A route that fetches afresh has to say so (`asksDiscord`) |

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

**Why:** TODO(Alex)

## Threat model

| Threat | Mitigation | Residual risk |
|---|---|---|
| Denial of service through fresh checks (0034's row) | Every write and every `asksDiscord` read counts towards 30 a minute per account; a test refuses each of the seven reads past that | A read that fetches afresh and isn't marked counts only towards 120; a review checks a new route that calls `freshMember` or `channelChoices` |
| Denial of service through cached reads | 120 a minute per account, 240 per address; each answered from the 30 s rights and the database | Four times the database reads an account could cause before; small next to SQLite's speed, still one process |
| Many accounts behind one address | 240 a minute per address, before any account is looked up | One address with two busy accounts can use all of it; a third is turned away for the minute |

## Consequences

- Clicking through a server's pages several times a minute works: two
  passes are about 36 reads and 8 Discord checks.
- A route that fetches the member afresh on a read has to add
  `asksDiscord`; one that forgets it is counted as a cached read. The
  test in `test/dashboard/servers.test.ts` names the seven there are.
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
