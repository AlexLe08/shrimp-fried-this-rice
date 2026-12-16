# 0019: The dashboard's new pages are a React app, built with Vite and served by Cloudflare at `/app`

Status: Accepted · 2026-12-04; superseded in part by [0022](0022-reload-when-the-bot-changes-under-an-open-page.md) (a reload when the bot's version changes under an open page) and [0038](0038-remaining-pages-and-bare-address-in-app.md) (today's pages and the bare address move to `/app`)

## Context

B6 of the plan's Track B is the dashboard's collections page: every
member's progress on one collection, and the signed-in member ticking
their own items (the owner's call of 2026-12-04, in place of
`/collection edit`'s multi-select menus). It wants things the
dashboard's pages don't do yet: values that change while the page is
open, from `/collection add` in Discord or another member's ticks
([0020](0020-live-updates-over-server-sent-events.md)), and progress
figures derived from every tick.

The dashboard today ([0009](0009-dashboard-on-hono.md)) is Hono in the
bot process, with pages from Hono's `html` helper. They have no scripts
and no styles: the bot sends `default-src 'none'` in each page's
Content-Security-Policy (`src/dashboard/app.ts`). Node runs `src/` by
type stripping, with "no build in the run or deploy path" (CLAUDE.md),
so no JSX. 0009 named Hono's JSX with a loader as the step up if
templates grew unwieldy. The `deploy` job (`.github/workflows/ci.yml`)
runs after the owner's approval, on a GitHub runner that works on the
VM over SSH: `git reset --hard origin/main`, `npm ci`, restart,
register commands, wait for the login.

The owner's calls on 2026-12-04, in reviewing B6's plan:

- **React with Vite, in TypeScript**, over the options below.
- **One repository**, with the site deployed on its own, so that it can
  stay up while the bot is down, and the site's build and dependencies
  stay out of the VM's deploy.
- **The dashboard's hostname, not a second one**: the site at
  `shrimp-fried-rice.alexle.dev/app`. The bare address stays Hono's
  landing page for now and moves to React later.

How the page updates in the browser, weighed with the owner:

| Option | Build step | New dependencies | Cost |
|---|---|---|---|
| Plain script files | None | None | Fine for a value or two; a tick changes a cell, a progress row, a summary and a "needed by" count, all kept by hand |
| htmx (the server sends HTML fragments) | None | One file | Suits whole panels, not hundreds of small cells; new to learn |
| Preact with `htm` (components without JSX) | None | Two small packages | React's model without a build; templates are strings, so props aren't type-checked |
| **React with Vite, in TypeScript** | Yes | React, Vite and their tooling | A build, and somewhere to run it; TSX checked by `tsc` like the rest |
| Angular | Yes | Many | Built for large apps; nothing here needs it |

Where the site runs and is deployed:

| Option | Site up while the bot is down | Cost |
|---|---|---|
| Built and served by the bot on the VM | No | The build runs in the VM's deploy: one that fails after the `git reset` leaves new server code beside old or missing pages at the next restart |
| **One repository; the site built in GitHub Actions and served by Cloudflare; its data from the bot** | Yes: the app, its docs and an "offline" state; not the data | A second deploy target, behind the same approval |
| A separate repository for the dashboard | Yes, as above | The API's types copied or published; one feature becomes two coordinated PRs, and the two drift apart |
| The dashboard as its own process on the VM | Only while the VM is | Two processes sharing SQLite, against [0004](0004-feature-storage-modules.md); systemd already restarts a crashed bot in seconds |

Cloudflare's documentation, read 2026-12-04 (Sources):

- Cloudflare recommends Workers with static assets for new sites, over
  Pages: "For new static sites and full-stack applications, start with
  Cloudflare Workers." Pages isn't deprecated.
- "Requests to static assets are free and unlimited." Only requests
  that run a Worker's code count towards the free plan's 100,000 a day.
- A Worker with static assets can sit on a route with a path:
  "Set `assets.base_path` to serve static assets from a URL subpath",
  with `example.com/blog/*` as the example (Wrangler 4.148.0 or later).
  "Routes add Workers functionality to your existing proxied hostnames,
  in front of your application server."
- A route's path may end in `*`, which "matches all suffixes of that
  path": `path*` matches `/path` itself; `path/*`, by the same rules,
  probably doesn't (not stated).
- `not_found_handling: "single-page-application"` answers a path with
  no file with `index.html` and `200 OK`, for an app that routes in the
  browser.

## Decision

The dashboard's new pages are a React app in TypeScript, in `web/` with
its own `package.json` and lockfile, built by Vite. GitHub Actions
builds it, and the `deploy` job, after the bot's deploy and behind the
same approval, publishes it with Wrangler as a Cloudflare Worker made
only of static assets. The Worker sits on the routes
`shrimp-fried-rice.alexle.dev/app` and `shrimp-fried-rice.alexle.dev/app/*`
(or `/app*`, if those two don't serve both), with `assets.base_path`
`/app` and single-page-application fallback. It runs no code of its
own. The deploy restarts the bot only when a merge changed something
outside `web/`, and publishes the site only when it changed `web/`.

Everything else on the hostname reaches the bot through the tunnel as
before ([0008](0008-dashboard-hostname-and-https.md)): login, the
Minecraft helpers' endpoint, today's Hono pages, and the app's data, as
JSON routes under `/api/` in the bot. The app and its data share one
origin. Today's pages stay Hono pages; the bare address stays Hono's
landing page until it moves to React, in a record of its own.

**Why:**

React is well known, and has the potential to scale best for future features as needed. This also allows me to split the website from the deploys of the bot so that both can have their deploys, builds and even some dependencies independent of one another, so that the bot side will have less frequent downtime when deploys happen from dashboard updates.

## Consequences

- The VM's deploy is unchanged: no build on the VM, and the root
  `npm ci` never installs React or Vite, which are `web/`'s development
  dependencies, bundled into the files. CLAUDE.md's "no build in the
  run or deploy path" still holds for the bot. The bot gains no runtime
  dependency. CLAUDE.md, the README and `scripts/check.sh` gain `web/`'s
  commands in the PR that adds it.
- CI's `test` job, its id unchanged, also installs, lints, type-checks,
  tests and builds `web/`, so a PR that breaks the site fails the check
  `main` requires. `web/` stays on TypeScript `~6.0` with the rest.
  Which versions of Vite, React, its Vite plugin, Wrangler and a DOM
  environment for Vitest work with TypeScript 6.0 is checked when they're
  added, as for Hono. `web/` stays lean, so there's less to keep
  updated: no router library for a handful of pages, for one.
- A merge that changes only `web/` doesn't restart the bot, and one
  that doesn't change `web/` doesn't publish the site, as the owner's
  Why asks. The deploy job decides this itself, by comparing what
  changed against what each part last deployed (the VM's commit for
  the bot, the last published commit for the site), not only the
  merge's own diff, so a deploy that failed or was skipped isn't
  missed. CLAUDE.md forbids `paths:` filters on CI's triggers, and the
  `test` check must still run on every PR, so it's a step, not a
  trigger. The VM's files still follow `main` on every deploy.
- The deploy publishes the site after the bot has logged in, and not at
  all if the bot's deploy failed. A failed publish fails the job, with
  the new bot running and the old site still served. Cloudflare doesn't
  build on every merge by itself: that would put a new site live while
  the bot's deploy still waits for approval. For a few minutes either
  way, a new site can still meet the old bot, or the reverse, and the
  bot is down for the seconds of its restart. So the app shows a failed
  request as "the bot isn't reachable" and tolerates fields it doesn't
  know, and API changes are additive where they can be. The bot's
  `/health` says which version it runs; when it isn't the one the site
  was built with, the app shows "The dashboard was updated: reload"
  rather than failing quietly.
- The owner sets up the Cloudflare side by hand, once, as with the
  tunnel: the Workers free plan (which the owner checks asks for no
  payment method, as CLAUDE.md allows nothing that needs one), the
  route, and an API token limited to editing Workers and given an
  expiry date, kept with the account's id as secrets in GitHub's
  `production` environment. The Worker's settings (its routes,
  `base_path`, the fallback) are in Wrangler's config file in the
  repository, so they're reviewed in PRs and only the token is set by
  hand; the token's expiry is a date for the owner to renew it.
  Wrangler publishes from the GitHub runner, so nothing for the site
  reaches the VM.
- One origin keeps 0009's protections as they are: the `__Host-`
  session cookie (`Path=/`) reaches `/api/` from `/app` unchanged, with
  no CORS. Hono's CSRF middleware checks only form-like content types,
  so one middleware on all of `/api/*` checks `Origin` (or
  `Sec-Fetch-Site: same-origin`) for every request that changes
  something, whatever its content type, by the same rule; not each
  route for itself, so a new route can't forget it, and a test sends
  every such route a foreign `Origin`. `/app`'s
  own Content-Security-Policy is set in its `_headers` file:
  `'self'` for scripts, styles and connections, and nothing inline.
  Today's pages keep theirs.
- Access stays in the bot: every `/api/` route is in `ROUTE_ACCESS` and
  goes through the same checks as the server guard on
  `/servers/:guildId`, answering in JSON (a status, not a redirect or
  an HTML page), which `fetch` and `EventSource` can act on. The files
  under `/app` carry no data, and anyone may load them.
- With the bot down, `/app` still loads from Cloudflare and says so,
  with the docs the app holds; its data, the bare address and today's
  pages are down with the bot, as now. The VM down is the same.
- `/app*` would also match paths like `/apple`, hence the two routes
  first. Either way, no path of the bot's may start with `/app`; a test
  over `ROUTE_ACCESS` checks it.
- Inferred, not stated, and tried after the first deploy (there's no
  development hostname yet): the first publish is a shell page nothing
  depends on, so trying it live risks little. To try: that a path
  outside the routes still reaches the tunnel without running the
  Worker; that `/app` and `/app/servers/...` both serve the app; and
  that no request to it counts against the daily limit. All three held
  on the first publish, 2026-12-05 (`ORACLE_CLOUD_DEPLOYMENT.md`,
  section 14).
- The bare address moves to React later: a route for `/` alone first,
  if the files can be laid out for it; otherwise `/*` with routes that
  exclude the bot's paths ("A route can be specified without being
  associated with a Worker. This will act to negate any less specific
  patterns"), whose list then has to follow the bot's paths.
- 0009's status is "superseded in part by 0019 (new pages are a React
  app built with Vite)" and 0008's "superseded in part by 0019 (`/app`
  is served by Cloudflare, not the tunnel)", in the index too.

## Sources

Read 2026-12-04.

- Cloudflare: [Pages](https://developers.cloudflare.com/pages/),
  [Pages limits](https://developers.cloudflare.com/pages/platform/limits/),
  [migrating from Pages](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/),
  [static assets](https://developers.cloudflare.com/workers/static-assets/),
  [serving a subdirectory](https://developers.cloudflare.com/workers/static-assets/routing/advanced/serving-a-subdirectory/),
  [static assets binding](https://developers.cloudflare.com/workers/static-assets/binding/),
  [static assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/),
  [Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
  [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
  [routes](https://developers.cloudflare.com/workers/configuration/routing/routes/),
  [known issues](https://developers.cloudflare.com/workers/platform/known-issues/)
