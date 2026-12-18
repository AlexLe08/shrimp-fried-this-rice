# 0038: The dashboard's remaining pages and its bare address move to `/app`, tried first on a development hostname

Status: Accepted · 2026-12-16; superseded in part by [0039](0039-account-reads-counted-apart-from-discord-checks.md) (the dashboard's rate-limit figures)

## Context

[Decision 0019](0019-dashboard-pages-in-react-at-app.md) put the
dashboard's new pages in a React app at `/app`, served by Cloudflare,
with their data from the bot under `/api/`. It left today's pages as
Hono pages ([0009](0009-dashboard-on-hono.md)) and the bare address as
Hono's landing page, to move "in a record of its own". Since then
Settings, Automations, FFXIV, Collections and the Catalog were built in
`/app`, with its styling and server sidebar (`ServerNav`); the early
pages weren't. Those are, in `src/dashboard/pages.ts` with routes in
`src/dashboard/app.ts`: the landing page (`GET /`), the server list
(`GET /servers`), a server's reminders, read-only, and every Minecraft
page (the bridges, pairing, a bridge's settings, players' pictures and
members' links, regenerating and removing, My Minecraft accounts).
They have no scripts or styles: the bot sends each a
Content-Security-Policy of `default-src 'none'` with images only where
the route sets them (`imageSources`: My Minecraft accounts' previews).

On 2026-12-15 the owner asked to move them, and the bare address, to
`/app`. The plan, [`docs/plans/dashboard-pages-to-app.md`](../plans/dashboard-pages-to-app.md)
(#223), has the owner's calls of that day: a small hand-written style
system first, no CSS library; reminders move read-only; pages move as
they are, live updates later; old `/servers/...` addresses deleted with
no redirects, as the bot is pre-release; the bare address by a
Cloudflare Redirect Rule with Hono's `GET /` redirecting too; a
development hostname before any page moves (P0b); the few minutes
without a page after each port's deploy accepted; skins (mc-heads.net,
a mcskin.me fallback) left out. Its series is P0 (this record), P0b,
then P1 (the style system) to P10 (cleanup).

Decision [0037](0037-prs-sized-by-what-can-ship.md) asks for a threat
model before the first code PR: the series adds `/api/` routes (one
outside the server guard), moves secrets shown once into JSON, widens
`/app`'s image sources, changes where `/` goes, and P0b puts a second
hostname under `alexle.dev` in front of the owner's machine.

What the code does today, read on `main` at e9f3b3e:

- One `Origin` (or `Sec-Fetch-Site: same-origin`) check on every
  `/api/` request that changes something; Hono's `csrf` middleware,
  which looks only at form-like content types, on the rest
  (`app.ts`). Both accept only the exact public origin, so a sibling
  site under `alexle.dev`, same-site but not same-origin, passes
  neither.
- The session and OAuth-state cookies are `__Host-` (`Path=/`,
  `Secure`, `HttpOnly`, `SameSite=Lax`): only that exact hostname can
  set them.
- `requireSession` is registered on `/servers` and on
  `/servers/:guildId/*` and `/api/servers/:guildId/*` with
  `requireServer`; signed out, a page redirects to `/` and `/api/`
  answers 401 in JSON. 60 requests a minute per visitor, 30 per
  signed-in account (`rateLimit.ts`).
- Pairing and regenerating answer with the helper's config, its secret
  included, in the POST's HTML; a one-time form token
  (`formTokens.ts`: 30 minutes, at most 10,000 in memory, keyed to the
  form, the server, the user, and for regenerating the bridge) is used up before either
  does anything, so a reload or a double click can't pair twice.
- Get a code redirects to `?code=<one-time id>` (`shownCodes`), so a
  refresh doesn't show the code again; 5 codes per account per 10
  minutes (`LINK_CODES_PER_WINDOW`).
- A bridge's row holds both webhooks' ids and tokens and the
  `request_key` and `response_key` derived from the pairing secret
  (`core/database.ts`); a Hono page renders only what it shows.
- `/app`'s `_headers` give `/app` and `/app/*` one policy:
  `default-src 'none'; script-src 'self'; style-src 'self';
  connect-src 'self'; img-src 'self'; base-uri 'none'; form-action
  'self'; frame-ancestors 'none'`, `nosniff`, `Referrer-Policy:
  same-origin`.
- Every move between `/app` pages loads a new document: links are plain
  `<a href>` (`ServerNav.tsx`), code moves with `window.location`
  (`CatalogPage.tsx`, `CollectionsListPage.tsx`), and `App.tsx` reads
  the path once, with no `history.pushState`. So each page runs under
  the `_headers` policy of its own path.
- `messagePage` answers login's errors (not set up, cancelled, expired,
  too many, failed), the 429 outside `/api/`, the 413 of a form's body
  limit, the 404 of the not-found helper outside `/api/`, and "Pairing
  unavailable".

Facts from Cloudflare's and Vite's documentation, read 2026-12-15, are
under Sources.

## Decision

1. **Every remaining Hono page moves to `/app`**, one PR each as the
   plan's series has them, doing what it does today. Each page's data is
   JSON under `/api/servers/:guildId/…` at its page's level in
   `ROUTE_ACCESS`, behind the same guards; writes go through the one
   `/api/` `Origin` check and check the member afresh (decision 0012).
   Its `/servers/...` route is deleted in the same PR, with no
   redirect, and every link to it (the in-game `!link` answers,
   `ServerNav`, the "Go to your servers" links) changes with it.
2. **The server list is `GET /api/servers`**, signed-in, with its own
   `requireSession` registration for that exact path, answering 401 in
   JSON signed out. It lists what `/servers` lists, from
   `serversWithRights` (one fresh member fetch per shared server,
   reused for 30 s), and who is signed in.
3. **The bare address goes to `/app`** by a Cloudflare Redirect Rule
   matching the dashboard's hostname and the path `/` exactly, so `/`
   works while the bot is down, with Hono's `GET /` redirecting to
   `/app` too, so a missing rule still works. After login,
   `/auth/callback` and `POST /logout` send the browser to `/app`.
4. **Log out stays a form post to the bot's `/logout`** (`form-action
   'self'` allows it from `/app`), checked by Hono's `csrf` middleware,
   which P10 narrows to that one path. Not an `/api/` route: a sign-out
   is the one write that must also work from a page that failed to load
   its data.
5. **The bot keeps one minimal message page** (`messagePage` and nothing
   else of `pages.ts`) for what isn't `/app`'s to show: login's errors,
   which happen on the bot's own `/login` and `/auth/callback`; a 429
   outside `/api/`; and "Pairing unavailable" until P6. (Its 404 goes
   with the last `/servers/...` route; an unknown path keeps Hono's
   plain `404 Not Found`.) A 429 or
   a 413 can't be a redirect, and a login error before any session has
   nowhere better to go. Its policy stays `default-src 'none'`.
6. **Outside images only on the page that shows them.** P4 (My
   Minecraft accounts) adds an entry to `_headers` for
   `/app/servers/:guildId/minecraft/accounts` alone, after `/app/*`,
   that first removes the inherited policy (`! Content-Security-Policy`)
   and then sets the same policy with `https://cdn.discordapp.com` and
   `https://mc-heads.net` added to `img-src`; every other `/app` page
   keeps `img-src 'self'`. Without the `!`, Cloudflare would join the
   two policies with a comma and the browser would enforce both, so the
   stricter one would still block the pictures (Sources). The page keeps
   the owner's call of 2026-11-30 itself: no skin preview is rendered
   until the member asks, as the Hono page's policy did by adding
   mc-heads.net only on `?skins=show`. A web test checks the accounts
   entry's policy is `/app/*`'s apart from `img-src`, so the two can't
   drift. One wide policy for all of `/app` was weighed: one entry, but
   any page could then load from both hosts. A later page showing
   Discord pictures (P8's links, if they do) gets its own entry the
   same way.
7. **A config shown once stays guarded on the server.** Pairing and
   regenerating become a `GET` that issues a one-time token (the
   existing `formTokens`, keyed as now) and a `POST` that sends it and
   has it used up before anything changes, answering with the config,
   `Cache-Control: no-store`. The page holds the config in memory only:
   never in the URL, storage or the browser's history, and it's gone on
   reload, as now. A link code is in its `POST`'s answer only, in the
   page's memory, so `shownCodes` goes with P4.
8. **Answers are built field by field.** No new route passes a storage
   row through; webhook ids and tokens, `request_key`, `response_key`
   and the pairing secret are in no answer but the config shown once,
   and each route's tests check that.
9. **A development hostname before any page moves (P0b)**: one name
   directly under `alexle.dev` (such as `shrimp-dev.alexle.dev`, the
   owner's choice), on its own Cloudflare Tunnel from the owner's
   machine to Vite serving the site, which passes the bot's paths
   (`/health`, `/api`, `/login`, `/auth/`, `/logout`, `/minecraft/`,
   `/pictures/generated/`, `/` exactly, and `/servers` until its last
   page moves: every path the bot still serves) to the local-dev
   application's bot. It runs only while
   the owner is testing, and serves a build through `vite preview`
   rather than the dev server, with `preview.allowedHosts` naming that
   one hostname. No Cloudflare Access in front of it: its Free plan asks
   for payment details at sign-up (Sources), which AGENTS.md's Hard constraints rule out.
   The production application never gains its redirect.

**Why:** The early features (reminders and Minecraft) don't use the React pages, the styling or the server sidebar that Settings and Automations introduced, so the dashboard looks and navigates like two different sites. While the bot is pre-release with no real users, we can afford a drastic move like taking every remaining page into `/app`. That includes switching to the new URLs outright with no redirects, and accepting a few minutes without a page after each deploy. A small style system of our own, built first, gives every page one structure. That makes the pages easier to read and lets them share components and styling where it fits, without adding a CSS library to maintain. The bare address moves with them, since 0019 left it for later. Each page moves as it is, and editing reminders and live updates come afterwards, so this series stays about the move. A development hostname comes first, so every port is tried end to end before it reaches production.

## Threat model

**Assets.** The pairing secret and the keys derived from it (whoever
has them can post as the bridge's server and read its chat); both
webhooks' tokens (whoever has one posts in that channel as the bridge);
link codes (whoever types one in game links that player name to the
member); sessions; who may open which server's pages; members' Discord
pictures and which servers they share with the bot; the local-dev
application's token and test database on the owner's machine.

**Actors and trust boundaries.** Anyone on the internet, who may load
`/app`'s files (they carry no data) and the bot's public routes; a
signed-in user, a member, moderator or admin of some servers and not
others; a page on a sibling host under `alexle.dev` (P0b's), same-site
but not same-origin; mc-heads.net and Discord's CDN, which see the
address of whoever loads a picture from them; Cloudflare, which
terminates TLS and runs the Redirect Rule, the Worker's assets and the
tunnels.

Standard tools carry most of it: TLS at Cloudflare and the tunnels;
Discord's OAuth2; `__Host-` cookies; the browser's
Content-Security-Policy, `SameSite`, `Origin` and `Sec-Fetch-Site`;
React's escaping of text; Hono's `csrf`, `bodyLimit` and
`secureHeaders`. Custom pieces: the
`/api/` `Origin` middleware, `ROUTE_ACCESS` and its test, the guards
(`requireSession`, `requireServer`, `requires`), `formTokens`, the
rate limiters, and each new route's field-by-field answer.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| A new JSON route says more than its page showed (a webhook token, a key) | Decision 8: answers built field by field, tests checking no token, key or webhook URL is in any answer but the config shown once | A field added later without a test; review checks each route against this row |
| A new route left out of the guards or at the wrong level | Every route in `ROUTE_ACCESS`, which a test checks against the registered routes; `/api/servers/:guildId/*` behind `requireSession` and `requireServer`; each route `requires` its level; writes check afresh (decision 0012) | The 30 s answer for reads (accepted in 0034) |
| `GET /api/servers` outside both guards | Decision 2: its own `requireSession` registration for the exact path, a test that signed out gets 401 JSON and that the list holds only servers the user may open | Each load costs one member fetch per shared server not in the 30 s cache, through the request queue reminders share; bounded by 30 requests a minute per account |
| Cross-site writes to the new routes | The one `/api/` `Origin` check, for every method that changes something, whatever its content type; `/logout` keeps Hono's `csrf` | None found |
| A sibling host under `alexle.dev` (P0b's) attacks production | Both checks need the exact production origin, which a sibling's `Origin` isn't, and `Sec-Fetch-Site` is `same-site` from it, not `same-origin`; `__Host-` cookies can't be set or overwritten from another host; `frame-ancestors 'none'` | `SameSite=Lax` cookies are sent on same-site requests, so a write route that skipped the `Origin` check would be reachable from the sibling; covered by the check being one middleware, not per route |
| A config shown once, replayed or shown twice | Decision 7: a one-time token used up on the server before pairing or regenerating; `no-store`; held in page memory only, never in a URL, so not in history, logs or a `Referer` | Anyone at the member's unlocked browser while the page is open; the same today |
| A link code seen by someone else | In the `POST`'s answer only, `no-store`, not in a URL; 5 per account per 10 minutes; 10 minutes' life | As above |
| Script injection on an `/app` page | React escapes text; no `dangerouslySetInnerHTML` in `web/src`; `script-src 'self'`, no inline | A bug that renders a URL a user chose as an `<img>` on the accounts page could load from Discord's CDN or mc-heads.net (decision 6); elsewhere only from `'self'` |
| Third parties learn who opens a page | Discord's CDN only for members' own pictures; mc-heads.net only after the member asks for previews (decision 6, the owner's call of 2026-11-30); `Referrer-Policy: same-origin`, so neither learns the page's address | On the accounts page the policy allows mc-heads.net from the start, so the asking is enforced by the page's code, not the policy as the Hono page's was; other pages allow neither host. The accounts entry depends on every page loading its own document: a client-side router would break it |
| The bare address's rule catches more than `/` | Decision 3: an exact path match on the dashboard's hostname (`http.host eq "…" and http.request.uri.path eq "/"`), written out in P2's steps; the owner checks `/login`, `/health` and a helper's poll after adding it | The rule lives in Cloudflare's settings, not the repository, so no PR reviews it. A query string on `/` is dropped (the rule's default), which nothing uses |
| The development hostname as a way in | Decision 9: up only while testing; `vite preview` of built files, not the dev server, whose advisories (about fifteen file reads or `fs.deny` bypasses since 2025, and one remote code execution in 2026-11, most affecting a dev server exposed to the network, which a tunnel does) would reach the owner's machine; `preview.allowedHosts` names the one hostname; the local-dev application's token and database only, never production's | With no Access in front, anyone who finds the name while it's up reaches the dev bot's dashboard; it still needs a Discord login to the dev application and shows only servers that application is in. Vite's preview server "is not designed for" production (Sources) and isn't hardened like a real one; kept updated, and down between tests. The name isn't secret: Universal SSL's wildcard keeps it out of Certificate Transparency logs, but its DNS record can be found |
| A page missing after a port's deploy | None: the deploy restarts the bot before it publishes the site (0019), so the old address is gone before the new page is there | Minutes per port, longer if the publish fails; accepted by the owner while pre-release (2026-12-15) |

## Consequences

- `pages.ts` shrinks to `messagePage` by P10, and `formTokens.ts`
  stays, for the API's one-time tokens. The per-page
  Content-Security-Policy code (`imageSources`) and `shownCodes` go;
  the bot's own answers keep `default-src 'none'`.
- Every page is styled once, in `web/`, and the sidebar reaches all of
  them. The bot no longer renders HTML a user sees, apart from its
  message page.
- `/app` loads while the bot is down, and so does `/` through the
  Redirect Rule; their data doesn't, and the app says so (0019). Hono's
  own `GET /` is down with the bot.
- An `/app` page costs at least two requests (the sidebar's summary and
  its own data) where a Hono page cost one, against the 30 a minute per
  account; a page making more than three on load folds its reads
  together.
- The Redirect Rule is set by hand in Cloudflare, outside the
  repository, like the Worker's token, and uses one of the free plan's
  10 per zone; its steps go in `ORACLE_CLOUD_DEPLOYMENT.md` so it can be
  rebuilt, as do P0b's tunnel and hostname. That the rule answers before
  the Worker's routes and while the tunnel is down follows from Redirect
  Rules being the first phase and ending evaluation, but Cloudflare
  doesn't say so: P2 tries it by stopping the bot.
- Without Cloudflare Access the development hostname is protected only
  by being down between tests. Whether a second tunnel, made with
  `cloudflared tunnel create` outside the Zero Trust dashboard, avoids
  its payment step isn't stated (the production tunnel exists, so the
  owner's account already has one without payment details, to confirm):
  the owner checks before P0b, and P0b stops if it asks for a card.
  The local-dev application's Redirects list gains the hostname's
  `/auth/callback` beside `http://127.0.0.1:8787/auth/callback`
  (Discord's docs imply a list; the Developer Portal shows it).
- The development hostname tries what runs on the owner's machine:
  sign-in, `/app`, `/api/`, live updates through Cloudflare, a phone.
  Not what only production has: the Redirect Rule (unless it's added
  for the development hostname too), the Worker's routes and the deploy
  itself.
- One process holds the one-time tokens, as now: a restart forgets
  them, and the page asks for a new one.
- Decision 0019 is superseded in part (today's pages staying Hono
  pages, and the bare address) and 0009 in part (pages through Hono's
  `html` helper).
- Revisit when: the bot is published widely or has real users (no
  redirects from old addresses, and minutes without a page, were
  accepted while pre-release); a page needs an image host or script
  source beyond decision 6's, or a client-side router is added (each
  page would no longer get its own path's policy); Cloudflare's free
  plan drops Redirect Rules or Tunnels, or asks for a payment method
  (or Access's Free plan stops asking for one); the development
  hostname needs to stay up unattended, or anyone but the owner tries
  it; or an `/app` page needs to work without the bot's data (an
  offline mode beyond 0019's).

## Sources

Read 2026-12-15.

- Cloudflare: [Single Redirects](https://developers.cloudflare.com/rules/url-forwarding/)
  (10 rules on the Free plan, per zone) and
  [their settings](https://developers.cloudflare.com/rules/url-forwarding/single-redirects/settings/)
  (301, 302, 307, 308; "Preserve query string … disabled by default");
  [phases](https://developers.cloudflare.com/ruleset-engine/reference/phases-list/)
  (`http_request_dynamic_redirect` first; Workers and origins not
  mentioned);
  [Universal SSL's limits](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/)
  (the root domain and first-level subdomains; deeper names "will not
  serve a valid certificate");
  [Zero Trust setup](https://developers.cloudflare.com/cloudflare-one/setup/)
  ("If you chose the Zero Trust Free plan, this step is still needed but
  you will not be charged": the payment details step) and
  [plans](https://www.cloudflare.com/plans/zero-trust-services/) (50
  users); [Tunnel](https://developers.cloudflare.com/tunnel/) ("Available
  on all plans") and
  [account limits](https://developers.cloudflare.com/cloudflare-one/account-limits/)
  (1,000 tunnels); [static assets' headers](https://developers.cloudflare.com/workers/static-assets/headers/)
  (a request matching several rules "will inherit all rules' headers",
  a header applied twice is joined with a comma, `! Name` removes what
  earlier rules added; 100 rules).
- Vite: [server options](https://vite.dev/config/server-options)
  (`allowedHosts`), [preview options](https://vite.dev/config/preview-options)
  (`preview.allowedHosts`, defaulting to the server's),
  [CLI](https://vite.dev/guide/cli) ("Do not use this as a production
  server as it's not designed for it"), and its
  [security advisories](https://github.com/vitejs/vite/security/advisories)
  (CVE-2025-30208, -31125, -31486, -32395, -46565, -58752, -62522;
  CVE-2026-39363, -39364, -39365, -53571, -112946, -112947, -118662;
  CVE-2026-140097, remote code execution, fixed in 8.3.7).
- Discord: [OAuth2](https://docs.discord.com/developers/topics/oauth2)
  ("the first URI in your application's registered list").
