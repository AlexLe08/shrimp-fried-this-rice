# 0034: Threat model and limits of the admin and moderator tiers

Status: Accepted · 2026-12-14; superseded in part by [0039](0039-account-reads-counted-apart-from-discord-checks.md) (the dashboard's rate-limit figures)

## Context

[Decision 0025](0025-server-settings-admin-and-moderator-roles.md),
accepted 2026-12-07 and built in #143 to #151 (#146 closed unmerged),
gives each server two tiers. Admins are the owner, Administrators,
admin roles, and Manage Server once the owner or an Administrator turns
it on (off by default). Moderators are the admins and moderator roles.
No one in timeout is either. Only the owner and Administrators change
who the admins are. The dashboard computes the tiers from one fresh
fetch of the member, reused for 30 s, and a write checks afresh
([decision 0012](0012-dashboard-checks-server-access-itself.md)).

0025 names who may do what, but not what it defends against, what it
leaves open, or when to look again. The owner's weekly status report
for 2026-12-07 to 2026-12-14 asked for both. An accepted record isn't
rewritten (`docs/decisions/README.md`), so this one adds them. Every
claim below is from the code on `main` at #208; "not checked" marks
what wasn't read.

## Decision

The tiers keep 0025's design. The threats below are mitigated as the
table says, and its residual risks are accepted until a trigger under
Consequences fires.

**Why:** The bot follows Discord's permissions and doesn't add its own. For a small Discord bot, server owners and their admin teams should be responsible for who they trust having the allowed roles, and which roles are meant to be allowed. A stolen login for up to 7 days or stale reads for 30–90 s are short and bounded, and acceptable for a few servers.

## Threat model

**Assets.** Who the admins are (`server_roles`, the Manage Server
switch, `src/settings/storage.ts`); the rest of a server's settings
(moderator roles, notices channel); its reminders, Minecraft bridges
and their keys, collections' catalogs and members' entries,
automations and FFXIV settings; members' usernames (decision 0029);
and the bot's own Discord permissions, which automations and notices
use on an admin's behalf.

**Actors.** A signed-out visitor on the internet; a signed-in user who
isn't a member of the server; a member; a moderator; an admin by role
or by Manage Server; the owner and Administrators (`changeAdmins`);
anyone in the server with Manage Roles; a Minecraft helper (its own
keys, out of scope here).

**Trust boundaries.** Cloudflare terminates TLS for
`shrimp-fried-rice.alexle.dev` and passes requests through the tunnel
to the bot on `127.0.0.1` (`src/dashboard/server.ts`; decision 0008),
except `/app`, static assets Cloudflare serves (decision 0019).
Discord is the source of truth for identity (OAuth2, `identify` only,
token revoked after one use: `src/dashboard/auth.ts`) and for roles,
permissions and timeouts (`members.fetch` with `force: true`:
`src/dashboard/access.ts`). The bot's database is the source of truth
for which roles are in which tier.

**Standard tools.** Discord OAuth2 with a `state` cookie compared in
constant time; `__Host-` cookies, `Secure`, `HttpOnly`,
`SameSite=Lax`; session tokens of 32 random bytes, stored only as a
SHA-256 hash, 7 days (`src/dashboard/sessions.ts`, `storage.ts`);
Hono's `csrf` and `secureHeaders` middleware; a CSP with
`default-src 'none'` and `frame-ancestors 'none'` on Hono's pages
(`src/dashboard/app.ts`). **Custom:** the `/api/*` Origin check, the
guard and `requires`, `tiersOf`, the 30 s answer cache, the rate
limiters (`src/dashboard/rateLimit.ts`) and `ROUTE_ACCESS` with its
test.

| Threat | Mitigation in the code | Residual risk |
|---|---|---|
| Spoofing a session | Login only through Discord OAuth2 with `state` (`app.ts`, `/auth/callback`); random token hashed at rest (`sessions.ts`); `__Host-` cookie, so a sibling site under `alexle.dev` can't plant one | A stolen cookie works until it expires (7 days) or the user logs out; no binding to device or address. Losing a right still applies within 30 s, as rights aren't in the session |
| CSRF on writes | Hono's `csrf` for forms; for `/api/*`, every method but GET/HEAD/OPTIONS needs `Origin` equal to the public origin or `Sec-Fetch-Site: same-origin` (`app.ts`); `SameSite=Lax`; tested by "refuses a form from another site" (Hono's `csrf`) and by `describe('api writes')`'s "refuses %s from another origin, or with none" (the `/api/` check), both in `test/dashboard/servers.test.ts` | A GET that changed something would pass; none was found among the routes read, but nothing enforces it. Anything that runs script on the same origin (`/app`, Cloudflare's Worker) passes the check |
| An admin by role or Manage Server changing who the admins are | `POST /api/servers/:guildId/settings` refuses a change to the admin roles or the switch unless the fresh answer has `changeAdmins` (`app.ts`; `tiersOf` in `src/settings/tiers.ts`); a role in both tiers refused (`saveRoleSettings`) | Discord's own hierarchy is outside the bot: anyone with Manage Roles can give themselves an admin or moderator role below their highest, and becomes one within 30 s. The tiers are as strong as who can assign those roles |
| A moderator acting as admin | Each route names its level with `requires(...)`; admin-only writes check `admin` afresh (`refusedAfresh` in `app.ts`, `adminAfresh` in `ffxivRoutes.ts` and `automationsRoutes.ts`, `canManageBridges` in `src/minecraft/pairing.ts`); `/collectionadmin` gates each subcommand by tier (`src/collections/commands/collectionadmin.ts`) | Commands that are one tier throughout keep Discord's gate alone (0025); a server's Integrations overrides decide who sees them |
| Stale rights within the 30 s answer | Writes ask Discord afresh (`rightsIn(…, { fresh: true })`); reads and the guard use the cached answer (`ACCESS_CACHE_MS`, `access.ts`) | A removed admin or moderator keeps reading for up to 30 s; an open collections stream re-checks every 60 s from the cached answer (`RECHECK_MS`, `liveStreams.ts`), so up to about 90 s. Automations and FFXIV streams fetch afresh at each re-check |
| IDOR across guildIds | The guard fetches the member in the `:guildId` of the path before any handler; the same 404 for "not a member" and "bot not there"; records looked up by guild and id (`getCollection(guildId, id)` in `src/collections/storage.ts`, `bridgeIn` in `app.ts`) | Not checked for every storage call behind every route; a lookup by id alone would cross servers |
| A route missing from `ROUTE_ACCESS` | "declares the access of every route the app serves" and "by right" (`test/dashboard/servers.test.ts`) fail on an undeclared route or a wrong level | The test checks the guard, not a handler's own fresh check: a write that skips it passes |
| A role deleted or renamed | Tiers hold role ids, so a rename changes nothing; `GuildRoleDelete` removes it (`src/settings/events/roleDelete.ts`); the page hides and drops a role the server no longer has (`roleSettingsOf`) | A deleted role's id stays in the table if it went while the bot was down; it grants nothing, as no member can hold it |
| Manage Server counting as admin | Off by default; only `changeAdmins` turns it on (`setManageServerIsAdmin`, route above) | Once on, every Manage Server holder is an admin, a choice the server makes knowingly |
| An automation outliving its author | `canManageRole` (`src/dashboard/automationsApi.ts`): a role step only for a role the admin could give in Discord, checked at save and, partly, when switched on (see [0035](0035-threat-model-of-automations.md)) | The runner doesn't re-check the author (`created_by` is stored only, `src/automations/storage.ts`): a removed admin's automations run on with the bot's permissions until an admin switches them off |
| Bot's notices pointed where the admin can't post | `adminMayChoose` with a fresh fetch of the admin (`app.ts`, `src/core/postChannels.ts`) | None found |
| Denial of service through fresh checks | 60 requests a minute per visitor address (`CF-Connecting-IP`), 30 per account, a login gate (`rateLimit.ts`, `loginGate.ts`) | Each fresh check is a Discord call in the queue reminders share; many accounts can still add load (0012) |

## Consequences

- A lost right applies to writes at once and to reads within 30 s
  (about 90 s on an open collections stream). That is the accepted
  window; a session isn't ended when rights change.
- The answer cache, rate limits, login gate, form tokens and live
  streams are in memory in one process (`access.ts`, `rateLimit.ts`,
  `formTokens.ts`, `liveStreams.ts`). A second process would keep its
  own counts, doubling every limit, and its own 30 s answers.
- Fresh checks cost a Discord call each, a second for routes that also
  need the member's channel permissions. Discord's rate limits on them
  are not checked here beyond 0012's notes.
- Tiers trust Discord's role assignment. Who holds Manage Roles in a
  server decides, in practice, who can become a moderator or admin.
- For `/api/`, the Origin check and `SameSite=Lax` are the CSRF
  defence; both trust everything served on the same origin, `/app`
  included.
- Not covered: per-command allowed roles, protected roles, and ending
  a session when rights change. An audit log of settings changes
  wasn't found (not checked beyond `src/settings/`).
- Revisit when: a second bot process or instance runs the dashboard; a
  third tier or a per-feature role is added; a route writes without a
  fresh check, or a GET changes something; automations run for anyone
  but admins, or gain a new kind of step that uses the bot's
  permissions; the bot's server count makes per-server fetches costly
  (0012); `/app` gains code that runs on the server or a third-party
  script; or a security report, or any access seen in logs that the
  tiers should have refused.
