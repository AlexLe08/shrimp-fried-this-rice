# 0030: An FFXIV page in `/app`, with Lodestone news set up there only

Status: Accepted · 2026-12-12

## Context

Two FFXIV features were planned or built with commands of their own:

- **Trial member follow-ups** (`/recruit`, #39 to #41), the moderators'
  tier on the settings page (`settings/commandAccess.ts`), Manage Server
  by default in Discord (`setDefaultMemberPermissions`), with
  `/recruit config` setting the channel the follow-ups post in, the role
  they ping and the default number of days. Unlike `/collectionadmin`
  (D2a-4a), `/recruit` doesn't check the tier in code.
- **Lodestone news and scheduled events** (Track C of
  [`minecraft-ff14-features.md`](../plans/minecraft-ff14-features.md#track-c-lodestone-news-and-scheduled-events)),
  not yet built, designed around a `/lodestone` command with
  subcommands to subscribe, choose a region, and set maintenance events
  and announcements.

On 2026-12-11 the owner cancelled moving single-feature settings onto the
server settings page (#185 to #187, with a withdrawn draft numbered 0030,
which never merged; this record takes the number): a setting used by one
feature stays with that feature. The owner then asked for a page in `/app`
that houses a server's FFXIV features, Lodestone set up on the dashboard
only, and the page taking over `/recruit`'s settings. The plan,
[`ffxiv-page.md`](../plans/ffxiv-page.md) (#189), records those calls and
the owner's second round.

Lodestone was weighed against the automations
([0028](0028-automations-as-a-typed-json-spec.md)), which are built around
a member: one run per member per automation, a `check` step that fetches
the member, role steps, `{user}`. Lodestone has no member, and its
maintenance events keep state across posts.

| Option | Cost |
|---|---|
| **Lodestone its own feature, emitting an in-process event a trigger can listen to later** | A second way to post to channels beside the automations, until a trigger exists |
| Lodestone its own feature, no event | A trigger later means touching the poller |
| Lodestone's polling its own, its posting done by automations | Runs about something other than a member, steps checked per trigger, posts with embeds and news placeholders, and a record superseding 0028's "Features with their own data and commands … stay their own" |

| Option | Cost |
|---|---|
| **Set up on the FFXIV page only** | A bot without a dashboard (local development, a self-host) can't set Lodestone up, nor follow-ups once `/recruit config` goes |
| A `/lodestone` command, as Track C had it | Settings in two places once the page exists, or a command with a dozen options |

## Decision

A server's FFXIV features live on one page in `/app`
(`/app/servers/<id>/ffxiv`), each a section that checks its own right:
trial member follow-ups for the moderators, Lodestone news changed by the
admins and seen read-only by the moderators when the admins allow it.
Lodestone is set up there only, with no `/lodestone` command, as its own
feature whose poller tells new posts to an in-process event that a
`lodestone_posted` automation trigger may listen to later.
`/recruit config` is replaced by the page's follow-ups section once that
section has been tried live; the rest of `/recruit` stays.

**Why:** This bot is becoming very multipurpose, and some features are a bias of mine to have mainly as its features I seek to use. As a result I chose to have FFXIV features go to its own page for organization purposes. If the bot ever achieves more users, then implementing toggles for features they want active or not would be easier to do when pages are organized as they are. /recruit config's move to being page-only settings is also part of that organization vision. Lodestone also is a feature with settings that only need to be set by admins and owners. Regular server members typically only care about where the Lodestone output is, and can always check the official site if they prefer that over Discord messages.

## Consequences

- The page opens to the server's moderators, admins included (0025's
  tiers), and `GET /api/servers/<id>` gains `pages.ffxiv`. Its routes go
  under `/api/servers/<id>/ffxiv/`, each in `ROUTE_ACCESS`, the writes
  asking Discord afresh ([0012](0012-dashboard-checks-server-access-itself.md)).
  The Lodestone section's read route answers 404 to a moderator while the
  admins' toggle is off.
- `/recruit config` is removed in a PR of its own (F2 in the plan), after
  the owner has tried the page's section live. Until then both set the
  same settings, and the hints name both. After it, a bot without a
  dashboard configured can't set up or resume follow-ups; its hints name
  the page without a link. Local development still can: `DASHBOARD_URL`
  may be `http` on `localhost`.
- The follow-ups' settings follow the server settings' moderator tier
  (0025), on the page and in the command alike: the owner,
  Administrators, the admin and moderator roles, and Manage Server only
  while the server's switch for it is on (off by default); no one in
  timeout (the owner, 2026-12-12). Every `/recruit` subcommand checks
  the tier in code, as `/collectionadmin` does, in a PR before F1, so the
  command and the page agree. Discord's own gate stays in front of the
  command: Manage Server by default, widened in Integrations, which the
  settings page's command access shows. So a member with Manage Server
  alone, while the switch is off, loses `/recruit` with that PR, and a
  moderator role needs an Integrations entry to reach the command (not
  the page).
- The page groups a feature's settings, but switching a feature off per
  server isn't part of this: it would also need the feature's commands,
  scheduled checks and posts to honour the switch, a change of its own.
- Commands gain a way to link the dashboard: today only
  `authConfigFromEnv` (`dashboard/auth.ts`) reads `DASHBOARD_URL`.
- Members still act on Lodestone posts in Discord (C4's **Create event**,
  C5's **Fix times** and **Remove event** buttons): actions on a post
  where it is, not settings.
- Posting stays in the poller, not a listener: it posts and records
  deliveries inside its scheduled check, awaited and with the check's
  `AbortSignal`, so shutdown waits for sends and nothing touches the
  database after it closes. The event fires after a delivery is
  recorded, and a later trigger only starts automation runs from it.
- This agrees with 0028, which already says features like Lodestone stay
  their own and may later emit a trigger, and supersedes nothing. The
  `lodestone_posted` trigger comes with its own record when a server
  needs routing beyond "this category goes to that channel".
- Track C's own record (fetching from an outside service, and creating
  Discord scheduled events) still comes with its storage and poller (C2).
