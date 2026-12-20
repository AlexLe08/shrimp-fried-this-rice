# Plan: the dashboard's remaining pages, and its bare address, in `/app`

The owner's ask (2026-12-15): the dashboard's early pages (reminders, the
Minecraft pages) don't use the React site at `/app`, its styling or its
server sidebar, as Settings, Automations, FFXIV and Collections do.
Move them there, onto one styling structure, and move the dashboard's
bare address to React with them, which
[decision 0019](../decisions/0019-dashboard-pages-in-react-at-app.md)
left for later ("in a record of its own").

This plan comes after D2a and B8 in
[Track D](minecraft-ff14-features.md#track-d-web-dashboard). It doesn't
add features: each page does what it does today. Editing reminders (D2)
and live updates come after it.

## The owner's calls (2026-12-15)

- **A small style system first** (option b of three: keep `app.css` as
  it is, a hand-written style system, or a CSS library such as
  Tailwind). CSS custom properties for colours and spacing, and a few
  shared components (a button, a notice, a section), applied to the
  pages already in `/app` before any page moves, so every ported page is
  built on them. No CSS library.
- **Reminders move read-only.** Editing them on the dashboard is a
  feature of its own, after this plan, not part of it.
- **Pages move as they are**, loading their data when they open. Live
  updates (the Minecraft server's state, the reminders' status) come
  afterwards, over decision 0020's streams.
- **Old addresses go, with no redirects.** Each page's `/servers/...`
  route is deleted in the PR that moves it, as the bot is pre-release and
  has no real users yet. Anything that links an old address changes in
  that same PR: the bot's own links (the in-game `!link` answers,
  `/servers`' links) and the site's (`ServerNav`'s "All your servers",
  the "Go to your servers" links on the Automations, Collection and
  Collections pages, and the `/app` home page's link to `/`).
- **Folded in from the roadmap's Later list:** removing
  `collectionSettings` from `GET /api/servers/<id>` (always false since
  decision 0029), and naming members on a bridge's links page through
  `core/memberNames.ts`, as the collections page does. The other Later
  items stay there.
- **A development hostname first** (2026-12-15, after reading the
  plan's risks), so each port is tried before it reaches production:
  P0b below, from the roadmap's Later list.
- **The few minutes without a page after each port's deploy are
  accepted** (2026-12-15), rather than two PRs per page (see Risks).
- **Skins stay out of this plan.** Some users can't get their skin from
  mc-heads.net; the owner wants mcskin.me as a fallback, for both the
  dashboard's previews and the webhook avatars in Discord, not as a
  replacement. That's its own change, later (see After this plan), so
  this plan's pages keep mc-heads.net.

## What moves

The Hono pages today (`src/dashboard/pages.ts`, routes in
`src/dashboard/app.ts`), with no scripts and no styles, as their
Content-Security-Policy forbids both:

| Today | Level | In `/app` |
|---|---|---|
| `GET /`: the landing page, Login, Log out | public | `/app` (signed out: Login; signed in: the server list) |
| `GET /servers`: the servers the user may open | signed-in | `/app` |
| `GET /servers/:id`: the server's reminders, read-only | admin | `/app/servers/:id/reminders` |
| `GET /servers/:id/minecraft`: the bridges, each server's state | admin | `/app/servers/:id/minecraft` |
| `GET`/`POST …/minecraft/new`: pairing, the config shown once | admin | `/app/servers/:id/minecraft/new` |
| `GET`/`POST …/bridges/:bridgeId`: a bridge's settings, post kinds, down mark | admin | `/app/servers/:id/minecraft/bridges/:bridgeId` |
| `POST …/bridges/:bridgeId/pictures`: players' pictures | admin | a section of the bridge's page |
| `POST …/bridges/:bridgeId/links/remove`: members' links | admin | a section of the bridge's page |
| `GET`/`POST …/bridges/:bridgeId/regenerate`: a new config, shown once | admin | `…/bridges/:bridgeId/regenerate` |
| `GET`/`POST …/bridges/:bridgeId/remove` | admin | `…/bridges/:bridgeId/remove` |
| `GET …/minecraft/accounts` and its `code`, `unlink` and `picture` posts: My Minecraft accounts | member | `/app/servers/:id/minecraft/accounts` |

What stays on the bot: `GET /`, as a redirect to `/app` (below), `/health`, `/pictures/generated/:file`, `/login`,
`/auth/callback`, `POST /logout`, the Minecraft helpers' sealed routes
under `/minecraft/`, and every `/api/` route.

Each page's data becomes JSON under `/api/servers/:guildId/…`, listed in
`ROUTE_ACCESS` at the level its page has today, behind the same guard,
answering in JSON (decision 0019). Writes go through the one `Origin`
check on `/api/`, and a route that changes something checks the member
afresh (decision 0012), as the form routes do now.

## Things to settle in the decision record (P0)

Decision 0037 asks for a threat model before the first code PR, as this
adds `/api/` routes and changes `/app`'s headers. To cover:

- **Images on `/app`.** Its `_headers` allow `img-src 'self'` only. My
  Minecraft accounts shows members' Discord pictures
  (`cdn.discordapp.com`) and, once asked, skin previews from
  mc-heads.net. `_headers` is one static policy, not set per page as the
  bot does now, so mc-heads.net would be allowed on every `/app` page;
  the page keeps the owner's call of 2026-11-30 by not rendering a skin
  preview until the member asks for previews. The record weighs that
  against a narrower `_headers` entry for the accounts path alone.
- **Secrets shown once.** Pairing and regenerating answer with the
  helper's config, secret included. Today that's in the HTML response,
  behind a one-time form token (`dashboard/formTokens.ts`) so a reload or
  a double click can't pair twice. As JSON: the page fetches a token,
  sends it with the POST, and the bot uses it up before pairing, so the
  guarantee stays on the server, not on a disabled button. The answer
  carries `Cache-Control: no-store`, as every bot response does.
- **One-time code pages.** My Minecraft accounts' Get a code redirects
  to a one-time id today, so a refresh can't show it again. As JSON, the
  code is in the POST's answer only, held in the page's memory.
- **The server list's route.** `GET /api/servers` is signed-in and not
  under `:guildId`, so neither guard covers it today (`/servers` and
  `/api/servers/:guildId/*` each have their own registration): it needs
  its own session check answering 401 in JSON. Each load asks Discord
  for the user's rights in every server the bot shares with them
  (`serversWithRights`, as `/servers` does), under the per-account page
  limit and decision 0012's 30 s answers.
- **Log out.** `POST /logout` is a form post checked by Hono's CSRF
  middleware. From `/app` it stays a form post to the bot (`form-action
  'self'` allows it), not an `/api/` route, so that check stays (or
  moves to the `/api/` `Origin` check's rule), and P10 says which.
- **The bot's message pages.** `messagePage` answers more than login's
  errors (login not set up, a refused callback): a 429 from the rate
  limits on any path outside `/api/`, `/login` and `/auth/callback`
  included; a 413 from the body limit; the 404 for a path outside
  `/api/`; and "Pairing unavailable". Either the bot keeps one minimal
  message page for these, or sends the browser to `/app` with a reason
  the page shows (which a 429 or 413 can't do as a redirect). To decide
  with P2; P10 removes `pages.ts` only once each has its answer.
- **The bare address** (below).

The record also names its limits and a **Revisit when** line (decision
0037): the bare address's redirect lives in Cloudflare's settings, not
the repository, and `/app` loads while the bot is down but its data
doesn't.

## The bare address

Weighed with the owner (2026-12-15):

| Option | `/` while the bot is down | Cost |
|---|---|---|
| **A Cloudflare Redirect Rule, `/` to `/app`, and Hono's `GET /` redirecting too** | Works: the rule answers at Cloudflare's edge | The rule is set by hand in Cloudflare, once, like the Worker's token; the free plan's number of rules is to check in the record |
| Hono's `GET /` redirecting alone | Down with the bot | None |
| The Worker serving the app at `/` | Works | With `assets.base_path` `/app`, `/` isn't under it, so it needs Worker code (counted against the free plan's daily requests) or a `/*` route excluding every bot path by hand |

The first, with Hono's redirect kept so a missing rule still works.
After login, `/auth/callback` sends the user to `/app`, not `/`.

## The series

Each is one PR that ships on its own and can be tried live, under
decision 0037's 600 lines of production code. Each moving PR adds the
page's JSON route and its React page, deletes the Hono route and page,
deletes or moves their tests (the PR says which), and adds the page to
`web/src/routes.ts` and the sidebar's links (`ServerNav`, which links the
Hono pages until then).

- **P0. The decision record.** Docs only. The threat model above; supersedes 0019 in part (the bare
  address, and today's pages staying Hono pages) and 0009 in part (pages
  through Hono's `html` helper). It also covers P0b's hostname: what it
  exposes and who can reach it.
- **P0b. A development hostname**, before anything changes on the
  dashboard. Done (2026-12-16): decision 0038's item 9 settled the
  questions below; a locally managed tunnel to `vite preview`, set up as
  in `ORACLE_CLOUD_DEPLOYMENT.md`, section 15. A second name under `alexle.dev`, with its own Cloudflare
  Tunnel to the owner's machine running the local-dev application's bot
  and the site, so a branch can be tried end to end (sign-in, `/app`,
  live updates through Cloudflare, a phone) before it merges. Mostly the
  owner's setup in Cloudflare and the Developer Portal, written up as
  steps, with a small change to `web/vite.config.ts` if the site is
  served through Vite. To settle in it:
  - **The name.** One level under `alexle.dev` (such as
    `shrimp-dev.alexle.dev`), as Cloudflare's free certificate covers
    `alexle.dev` and `*.alexle.dev` only, not a name under
    `shrimp-fried-rice.alexle.dev` (to check).
  - **How `/app` is served there.** Leaning: the tunnel points at Vite
    (`npm --prefix web run dev`, or `preview` for the built files),
    which passes the bot's paths on to the local bot, as it already
    does for `/health` and `/api`, widened to `/login`, `/auth/`,
    `/logout`, `/minecraft/` and `/`. One origin, as in production, and
    no second Worker or publish from a branch (agents never run
    `wrangler deploy`). Vite needs the name in `server.allowedHosts`.
  - **Who can reach it.** A development server reachable from the
    internet is a target (Vite's dev server has had file-reading
    vulnerabilities), so it runs only while the owner is testing, and,
    if it asks for no payment method (to check, as CLAUDE.md allows
    none), Cloudflare Access in front of it, letting in the owner alone.
  - **Sign-in.** The local-dev application's OAuth2 redirect gains the
    name's `/auth/callback`, and the local `.env`'s `DASHBOARD_URL`
    becomes the name while testing.
- **P1. The style system.** CSS custom properties (colours, light and
  dark, spacing, type sizes) and shared components for what every page
  repeats: a button (and its danger form), a notice (saved, problem), a
  section with its heading, a form field with its hint. Applied to
  Settings, Automations, FFXIV, Collections and the Catalog, with no
  change to what they do. Publishes the site only. May split in two
  (the properties and components with one page, then the other pages) if
  it passes 600 lines. Split (2026-12-16): **P1a**, the properties, the
  components (`web/src/ui.tsx`) and the Settings and FFXIV pages, which
  share their sections' shape; **P1b**, Automations, Collections, a
  collection and the Catalog, where the danger form gets its first
  buttons (the delete and take-out confirmations). The section component
  is `PageSection`, as `LodestoneSection.tsx` already names its data
  `Section`. P1a comes to about 620 changed lines of production code:
  most of `app.css`'s are literal values swapped for the properties one
  for one, and the properties without the components (or the reverse)
  wouldn't be useful on their own.

  The aim is a consistent layout, not the final look (the owner,
  2026-12-16, after looking at P1a on the development hostname): a
  larger redesign comes after this plan, likely from Figma or other
  design files. So the more of each page's markup lives in components,
  the more of that redesign stays in `ui.tsx` and `app.css`. The rule
  from P1b on: pages write no layout class names themselves, only
  `ui.tsx` does. A page's own styles (the automations' `automation-on`,
  `filters`, the grid's classes) are either brought under a component
  or kept as named page styles, and P1b says which.

  **P1b** also adds the components its pages repeat, all layout and
  presentation, each replacing what's written by hand on the pages
  converted so far:
  - **A load problem**: the problem's text, then Try again, or "Go to
    the dashboard" when trying again can't help (`ServerSettingsPage`,
    `CatalogPage`, `CollectionsListPage`, `AutomationsPage`; every
    page P2 to P9 moves needs it).
  - **A form's outcome**: the `aria-live` region holding the saved or
    problem notice after a save (Settings, Notices channel, Follow-ups,
    Lodestone's `saidFor`), so no new form leaves the live region out.
  - **A row of buttons**, spaced by the properties, instead of the
    `{' '}` between buttons side by side.
  - **The status lines**, `Lines`, copied word for word in
    `FollowUpsSection.tsx` and `LodestoneSection.tsx`, in one place.
  - **A page header**: the `h1`, its intro and its links ("Open the
    collection", "Edit the catalog"), which `App.tsx` writes for some
    pages and `CatalogPage` and `CollectionPage` write themselves.

  If it passes 600 lines, it is cut by page, not by component. Cut
  (2026-12-16): **P1b** is the components with Settings, FFXIV and
  Automations (about 510 lines), stacked on P1a's PR; **P1c** is
  Collections, a collection and the Catalog, stacked on P1b's. P1b also
  added `Hint`, `ChoiceList`, `VisuallyHidden` and `ConnectionStatus`
  (the live status line on the shell, Automations and a collection), so
  pages write none of those classes. The shell's own layout
  (`with-nav`, `has-nav`) stays in `App.tsx`, and the Automations list
  keeps its named styles (`automations`, `automation-on`,
  `new-automation`, `automation-editor`, and `field-problem` on a
  field the editor found wrong); P1c decides the grid's the same way.
  Automations keeps its own loading state rather than `LoadProblem`:
  its live stream tries again by itself, so there's no Try again to
  offer. The editor focuses its problem through `Notice`'s ref, no
  longer by finding the `notice-problem` class.

  P1c (2026-12-16, about 475 lines): Collections, a collection (its
  members' summary and grid) and the Catalog, their delete, remove and
  take-out confirmations on the danger form. It added `TableScroll`, the
  sideways-scrolling table, already used twice there, rather than wait
  for P5. The grid keeps its named styles (`grid`, `item-col`,
  `own-col`, `editing`, `pending`, `category`), as does the
  collection's `filters` row; the Catalog's sections are now
  `PageSection`s, so their forms stack like the Settings page's, the
  in-table edit form included.

  After P1c (2026-12-16, the owner's call): `app.css` split by layer
  into `web/src/styles/` (`tokens.css`, `base.css`, `components.css`,
  `pages.css`), `app.css` importing them in that order. Not a file per
  component or page: plain CSS isn't scoped, so more files would only
  add import order to get wrong. CSS Modules (scoped, built into Vite)
  are for the redesign to weigh, as they change every `className` and
  the tests that check them. Revisit when one page's styles pass about
  150 lines, a class clash causes a bug, or the redesign starts. Its
  PR is about 800 changed lines of production code, over decision
  0037's 600, but all of it is moved CSS with no declaration changed:
  it can't be thinner.

  Left out of P1b, each where its behaviour or first use is:
  - **Confirming a destructive action** (ask, then the danger button
    and Cancel, focus moved to the confirmation and back to what asked):
    written four times now (deleting an automation, removing catalog
    items, deleting a catalog, taking a member out), and P9's regenerate
    and remove add two. It moves focus, so it's a PR of its own with its
    own tests, after P1b and before P9.
  - **Channel and role pickers** (a channel marked "the bot can't post
    here" or with what the bot lacks; a role marked "takes Mention
    Everyone"), in Notices channel, Follow-ups and Lodestone: specific to
    Discord, so outside `ui.tsx`, to be taken out of those sections by
    the first page that needs one (not P7: a bridge's settings choose no
    channel).
  - **The config shown once**, by P6, and **a table that scrolls
    sideways** (the grid's `table-scroll`), by P5 for the bridges list.
- **P2. The landing page, the server list and the bare address.**
  `GET /api/servers` (signed-in: the servers the user may open, as
  `/servers` lists them, each with its pages) and who is signed in;
  `/app` shows Login when signed out, the server list when signed in,
  and Log out. Hono's `/` and `/servers` go (`/` redirecting to `/app`),
  the site's links to `/servers` and `/` point to `/app`, and the owner
  adds the Redirect Rule. Restarts the bot and publishes
  the site. Done (2026-12-17): `/` and the redirects go to `/app/`, with
  the slash, which `vite preview` needs; the Redirect Rule's steps are in
  `ORACLE_CLOUD_DEPLOYMENT.md`, section 14, with 302 rather than
  Cloudflare's default 301 so browsers don't keep it.
- **P3. Reminders**, read-only: `GET /api/servers/:id/reminders`, the
  master switch and each reminder as the page shows them now, from
  `reminders/reminderState.ts`, so the page and `/reminder status` still
  agree. Times are worked out in the browser. Done (2026-12-17): at
  `/app/servers/<id>/reminders`; the answer carries the bot's clock as
  `now`, so "in 2 hours" is worded from it rather than the browser's
  clock, and the exact time, in the viewer's own zone, is the tooltip
  (the Hono page gave it in UTC). Two requests on load (the navigation's
  summary and the reminders).
- **P4. My Minecraft accounts**: the member's links, Unlink, Get a code,
  and choosing a linked name's picture with its previews. The in-game
  `!link` answers' address (`src/minecraft/helperRoutes.ts`) changes to
  the new page in the same PR. May split in two (links and codes, then
  pictures) if it passes 600 lines.
  Split (2026-12-17) by what a member can't do without, rather than
  links then pictures, so nothing goes missing between the two deploys:
  **P4a** moves the whole page, links, Unlink, Get a code and each
  linked name's picture chosen by name, and deletes the Hono page and
  its four routes (`shownCodes` with them); **P4b** adds the previews
  (the member's Discord picture, the generated picture, the skin's face
  once asked for) and `_headers`' entry for the page (decision 0038,
  item 6), the one security-relevant piece, in a PR of its own.
  `/minecraft avatar` chooses pictures in Discord meanwhile too. P4a is
  about 910 changed lines of production code, over decision 0037's 600:
  366 of them are the Hono page and routes deleted, which can't stay
  once the page moves (no redirects), and its additions alone are about
  540. P4a's page makes two requests on load (the navigation's summary
  and the accounts).
  P4b done (2026-12-17): the bot works out each preview's address
  (`discordPicture`, and per link `previews.skin`, `generated` and
  `server`), the link's UUID inside the skin's address alone; the page
  takes one only from Discord's CDN, mc-heads.net or
  `/pictures/generated/`, and shows the skin's face only after "Show
  skin previews". `_headers` gets the entry for the path with and
  without a trailing slash, as Cloudflare's docs don't say whether a
  pattern matches it (production does apply `_headers` to the SPA
  fallback, checked with curl). `vite preview` sends `_headers`' headers
  (`web/headersFile.ts`, which the policy's test reads too), so the
  development hostname runs each page under its policy.
- **P5. The Minecraft list**: the bridges, their channels, whether chat
  reaches the game, and each server's state from `HelperHub.stateOf`.
  Done (2026-12-17): at `/app/servers/<id>/minecraft`, each bridge in a
  `PageSection` as the reminders are, not a table: each row is sentences
  (its state, its channels, its chat), which a table's cells would
  squeeze. The answer gives each state's `up`, `players` and `chat`
  (null when the helper can't tell), not when it was reported, and only
  the admin roles the server still has. The page takes a bridge's id
  only in the bot's shape, as it goes into the links to the bridge's
  pages. The Hono pages' "Back to its Minecraft servers" links and the
  settings save's and removal's redirects go to `/app`'s page. The
  Hono page's tabs go, the navigation linking both pages. Two requests
  on load (the navigation's summary and the list).
- **P6. Pairing**, with the one-time token and the config shown once.
  Done (2026-12-18): `GET /api/servers/<id>/minecraft/new` gives the
  member's channels and a token, `POST` uses it up first and answers the
  config; a refusal (400, or 502 when Discord or the bot failed) carries
  a new token and the channels afresh, naming a channel by id only, as
  the Hono page's rule had it. `formTokens.ts` stays for the API's
  tokens, keyed as before. The config is shown in `CopyText`, a
  read-only box in `ui.tsx` that P9's regenerate reuses. A send left
  unanswered, or refused as already sent, offers "Load the form again"
  rather than resending, as the bot may have paired it; one refused for
  too many requests keeps its token, as the rate limit answers before
  the token is used. Two requests on load (the navigation's summary and
  the form), the form's counted against the 30 that ask Discord.
  About 750 changed lines of production code, over decision 0037's
  600: 204 of them are the Hono page and routes deleted, which can't
  stay once the page moves (no redirects), and its additions alone are
  about 545; the routes without the page (or the reverse) wouldn't work
  on their own.
- **P7. A bridge's settings**: name, prefix, colour, default picture,
  the post kinds and the down mark, saved as today
  (`checkSettingsChange`) and queued to a connected helper.
  Done (2026-12-18): at `/app/servers/<id>/minecraft/bridges/<bridgeId>`,
  from `GET /api/servers/<id>/minecraft/bridges/<bridgeId>` (no
  `asksDiscord`: it reads the cache only) and `POST …/settings`, which
  answers the settings afresh or every field refused. Split from P8 by
  what an admin can't do without, as P4 was: the bot's page keeps
  players' pictures and members' links at its address until P8, its
  settings form and POST route deleted, linked from the new page and the
  Minecraft list, so nothing goes missing between the two deploys. A
  JSON body without `hiddenPosts` or `down` keeps what's saved, as the
  form's markers did. The kinds of post are copied into
  `web/src/bridgeSettings.ts`, which a root test pins to the helper's.
  No channel picker: a bridge's settings choose no channel, so taking
  it out of the FFXIV and settings sections waits for a page that needs
  it. Two requests on load (the navigation's summary and the settings).
  About 870 changed lines of production code, over decision 0037's
  600: 258 of them are the bot's form and route deleted, which can't
  stay once the page moves (no redirects), and its additions alone are
  about 610; the routes without the page (or the reverse) wouldn't work
  on their own.
- **P8. Players' pictures and members' links** on the bridge's page,
  links named through `core/memberNames.ts`. May be two PRs.
  Done (2026-12-19) in one: under the settings on
  `/app/servers/<id>/minecraft/bridges/<bridgeId>`, from
  `GET …/players`, loaded apart from the settings so they don't wait on
  Discord naming members, and `POST …/pictures` and
  `POST …/links/remove`, each answering the players afresh. A link's
  member comes with their username (the page is the admins', decision
  0029), as having left once Discord says so, or as not named yet. The
  bot's page showed their user ID, which the site never carries (the
  owner's call of 2026-12-08, with decision 0021), so it goes; for one
  who left, the username Discord gives for their ID (Get User, asked
  only about leavers, within the same 1.5 s wait) tells an admin who
  they were instead, as on the collections page. No Discord pictures on the links, so
  `_headers` needs no entry for the page. A picture left out of the
  body is refused rather than read as empty, which would remove it.
  The Hono page's rules move to the routes' tests (a name compared
  without case, the most pictures, a bridge removed while the body was
  read, Discord asked afresh). Three requests on load (the navigation's
  summary, the settings and the players), none counted against the 30
  that ask Discord. About 750 changed lines of production code, over
  decision 0037's 600: 237 of them are the bot's page and routes
  deleted, which can't stay once the page moves (no redirects), and its
  additions alone are about 500; pictures without links (or the
  reverse) would leave the other on a page of its own for a deploy.
- **P9. Regenerate and remove**, each a confirmation page, regenerating
  with its one-time token and the config shown once, and naming any old
  webhook Discord kept.
  Done (2026-12-19): at `/app/servers/<id>/minecraft/bridges/<bridgeId>/regenerate`
  and `…/remove`, from `GET`/`POST /api/…/regenerate` (the name and a
  token, then the config and the webhooks Discord kept) and
  `POST …/remove`. Each page is the confirmation, so the shared
  confirmation the plan's P1 list left for before P9 (ask, then the
  danger button and Cancel, focus moved) isn't needed here: that's for
  asking inside a page. A regenerate refusal names its channel from the
  bot's cache, as the Hono page did and the Minecraft list does, not by
  ID alone as pairing's: the channel is one of the bridge's own, not one
  the admin picked. Removing ends on "removed" with the way back, rather
  than the bot's redirect to the list when Discord kept nothing, so the
  page says what happened. Without pairing on the bot, the three routes
  answer `pairing-off` (503); the remove page loads the bridge's name
  from its settings' route, which doesn't, so it says so on Remove. The
  bot's pages, their four routes, `formText` and the form body limit go
  with them, and so the last form route: P10's form CSRF middleware has
  only `/logout` left, and the `/servers/:guildId/*` guard and the
  signed-out walk over the bot's own pages (`servers.test.ts`) guard
  nothing. Two requests on load each (the navigation's summary and the
  page's own). About 990 changed lines of production code, over decision
  0037's 600: 321 of them are the bot's pages, routes and form helpers
  deleted, which can't stay once the pages move (no redirects), and its
  additions alone are about 670. Remove could have shipped alone, but
  the two share their client (`bridgeConfig.ts`) and the webhooks
  Discord kept (`UndeletedWebhooks.tsx`), and together they take the
  bot's last form route and its form plumbing in one deploy rather than
  two approvals; the plan has listed them as one PR since P0.
- **P10. Cleanup**: `pages.ts` (or all of it but the minimal message
  page, if P2 kept one), `formTokens.ts` (unless P6 and P9 keep it for
  the API's tokens), the form CSRF middleware narrowed to `/logout` (or
  its check moved to the `/api/` `Origin` rule, as P0 decides), the
  per-page Content-Security-Policy code, and
  `collectionSettings` in `GET /api/servers/<id>`; their tests with
  them. `AGENTS.md`'s architecture rules (the pages under
  `/servers/:guildId`, `ROUTE_ACCESS`'s levels), the README's dashboard
  section, and 0009's and 0019's statuses.
  Done (2026-12-19): `pages.ts` is `messagePage` alone (P2 kept it), with
  `RoleChoice` and `generatedPicturePath` moved into `app.ts`, their one
  user; `formTokens.ts` stays, as P6 and P9 use it for the API's tokens;
  Hono's `csrf` runs on `/logout` alone, as P0 decided, so the helper's
  routes answer a form or untyped body with their own 415 (`json-only`)
  rather than its 403, still refused; the Content-Security-Policy is one
  fixed value with no `img-src` and `form-action 'none'`, as the message
  page has no form; the `/servers/:guildId/*` guard went with its last
  page, so an old address gets Hono's plain 404 signed in or out, rather
  than a redirect to log in first, and `notFound`, the session check and
  the account's rate limits answer only in JSON, every route behind them
  being `/api/`'s; and `collectionSettings` left `GET /api/servers/<id>`.
  Their tests went with them (the signed-out redirect for the bot's
  pages, the HTML 429 for an account's limit); new ones check the plain
  404 at an old address and CSRF on `/logout` alone. 0009's and 0019's
  statuses already named 0038 (P0), so they're unchanged.

Each PR's Deploys line says whether it restarts the bot, publishes the
site, or both. A PR that adds a route and the page that calls it does
both; the site may meet the old bot for a few minutes either way
(decision 0019), so a page shows a missing route as "the bot isn't
reachable" or "reload", as the others do.

## Risks

Noticed while planning (2026-12-15), for P0 and each port to take into
account. Those marked P0 go in the record's threat model or
Consequences.

- **A page missing for a few minutes after each port's deploy.** With
  no redirects, a PR deletes the Hono route and adds the React page
  together, and the deploy restarts the bot before it publishes the site
  (decision 0019), so between the two the old address answers 404 and
  the new page isn't there yet. If the publish fails, the feature has no
  page until it's fixed. Shipping the page first and deleting the Hono
  route in a second PR would close the gap at the cost of two deploys
  per page (decision 0037), so the plan accepts it while the bot is
  pre-release (the owner's call, 2026-12-15), and each PR's Deploys line
  says so. (P0)
- **JSON can say more than a page showed.** A Hono page rendered only
  what it displayed; a bridge's row also holds its webhook URLs and
  tokens and the keys derived from the pairing secret. Each new route
  builds its answer field by field, never by passing a storage row
  through, and its tests check that no token, key or webhook URL is in
  any answer but the config shown once. (P0)
- **Rules pinned by the page tests.** The Hono pages' tests hold rules
  that must survive the move: a refusal names a channel only from the
  member's own choices, never one they can't see; the hidden `posts`
  field keeps a saved choice from a form loaded before the switches;
  skin previews load only once asked for. Each port moves those cases
  to its route's and page's tests, and its PR lists them, rather than
  deleting them with the page.
- **More requests per page.** An `/app` page asks for the sidebar's
  summary and its own data, and P2's list for the servers, where a Hono
  page was one request. Against the 30 signed-in requests a minute per
  account and the 60 per visitor, each port counts its page's requests
  and says so in its PR; a page making more than three on load is a
  reason to fold its reads together.
  It happened after P5 (2026-12-17): clicking down a server's pages
  twice sends about 36 reads, and the owner was turned away.
  [Decision 0039](../decisions/0039-account-reads-counted-apart-from-discord-checks.md)
  gives each account 120 reads a minute and keeps 30 for what asks
  Discord afresh (writes, and the seven reads that fetch the member),
  and each address 240, rather than folding the reads, which would only
  move the point where clicking is refused. A port whose read fetches
  the member afresh marks it `asksDiscord`.
- **P1 changes how every `/app` page looks, with no visual tests.** Its
  PR lists the pages to look at, in both colour schemes and on a phone,
  and the owner looks at them on the development hostname before it
  merges.
- **Every step first tried on production.** Removed by P0b, the
  development hostname, which the owner put first (2026-12-15). Until it
  exists, nothing changes on the dashboard; after, each PR says what was
  tried there and what wasn't (what only production has: Cloudflare's
  Redirect Rule, the deploy itself).
- **The bare address's rule must match `/` alone.** A rule that also
  caught `/login`, `/auth/callback` or `/minecraft/` would break sign-in
  or the helpers. P2's setup steps give the exact expression, the
  owner checks `/login` and `/health` after adding it, and P0 checks
  how many rules the free plan allows. (P0)
- **P0 waits on the owner's Why.** The record is drafted with its Why
  as `TODO(Alex)` (AGENTS.md); P0b and P1, which change no route,
  needn't wait for it, but P2 onwards follow the accepted record.

## After this plan

- **Editing reminders** (D2): create, edit, toggle, snooze, delete and
  the master switch on the reminders page, calling the same functions
  the commands do. A feature of its own, planned after P3 is live.
- **Live updates** for the Minecraft page (the server's state) and the
  reminders page (their status), over decision 0020's streams.
- **mcskin.me as a fallback for skins** (the owner, 2026-12-15), in both
  places a skin is shown:
  - On the dashboard, the browser loads the picture, so a preview that
    fails from mc-heads.net can switch to mcskin.me
    (`https://api.mcskin.me/face/<player>`). `/app`'s `img-src` gains
    `api.mcskin.me`.
  - In Discord, a webhook's avatar is fetched by Discord, which shows
    its default avatar when that fails and tells nobody. So the bot (for
    linked players, `minecraft/linkedPictures.ts`) and the helper
    (`minecraft/bridge/avatars.ts`) would check mc-heads.net first, once
    per player with a short timeout, remember the answer, and send
    mcskin.me's address when it failed: a new outbound request from both.
  - To find out first: why mc-heads.net fails for those users (an
    offline-mode server or an unusual name would fail on both), whether
    Discord can fetch from `api.mcskin.me` (crafatar blocked Discord's
    fetchers), whether it takes a UUID with dashes (its docs show one
    without), and that it answers with Steve's skin, not an error, when
    Mojang is unreachable. Read from mcskin.me's docs on 2026-12-15: no
    API key, PNG, `?size=` 8 to 512, `Cache-Control: max-age=300`, MIT,
    run by one GitHub account (`tinybrickboy/mcskin-api`), self-hostable,
    no stated rate limits or terms.
  - A third-party source, so its own threat-model record (decision
    0037), and the helper's side needs every host to update `mcbridge`.
