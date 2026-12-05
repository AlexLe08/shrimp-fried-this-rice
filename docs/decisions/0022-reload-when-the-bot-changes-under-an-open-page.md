# 0022: An open `/app` page asks for a reload when the bot behind it changes version, not when it differs from the site's build

Status: Accepted · 2026-12-05

## Context

[0019](0019-dashboard-pages-in-react-at-app.md) deploys the bot and the
`/app` site separately from one repository: a merge restarts the bot only
when it changed something outside `web/`, and publishes the site only
when it changed `web/`, each compared with what that part last deployed.
For the minutes around a deploy, a new site can meet the old bot or the
reverse, so 0019's Consequences add: "The bot's `/health` says which
version it runs; when it isn't the one the site was built with, the app
shows 'The dashboard was updated: reload' rather than failing quietly."

Building B6b (2026-12-05) showed that the comparison it names never
settles once deploys are selective. The bot's version is a commit
(`/health`'s `Bot-Version` header, `src/core/version.ts`); the site's
would be the commit it was built from. A merge that changes
only `web/` publishes the site at the new commit and leaves the bot on
an older one; a merge that changes only the bot does the reverse. Both
are the normal case, not a deploy under way, and in both every page
would ask for a reload, and keep asking after it.

What the reload is for is a page that was open across a deploy of the
bot, whose code may be older than the API it now talks to. The options,
as put to the owner on 2026-12-05, who chose the last:

| Option | Settles after a selective deploy | Cost |
|---|---|---|
| The bot's version against the site's build commit (0019) | No | None to build, but wrong whenever one part is deployed without the other |
| An API version number shared by the bot and the site, bumped by hand on a breaking change | Yes | A number to remember to bump; a forgotten bump shows nothing |
| **The bot's version against the first one this page saw** | Yes | A page asks after any restart onto a new commit, also one whose API didn't change |

## Decision

An open `/app` page notes the bot's version the first time `/health`
answers, and asks for a reload ("The dashboard was updated") once the
bot reports a different one. The bot's version is the last commit that
changed something outside `web/`, read when it starts, the same rule
by which the deploy restarts it. It doesn't compare the bot's version with
the commit the site was built from. A version the bot doesn't report
(`/health` without `Bot-Version`) never triggers it.

**Why:**

Prompt members to reload a page older than the bot it talks to in order to reduce the number of members running an outdated page against a newer bot, without a reload loop when only one part is deployed.

Most apps compare the frontend's own build, because their usual problem is old JavaScript still running after a new site is published. Here, the site and the bot deploy separately, so the risk is old page code meeting a newer API.
An extra reload after a deploy that didn't change the API is cheap, but an API version someone forgets to bump fails silently.

A future revisit may involve compatibility checks on every request if an open page breaks after a deploy despite the prompt, or the API can't stay additive.

## Consequences

- A page loaded after a deploy never asks, whichever part was deployed,
  and a page open across a bot restart onto a new commit asks once and
  keeps asking until reloaded, also while the bot is down again.
- A restart onto the same code (a crash, systemd's restart) doesn't
  ask: the version is a commit, not the process. Not HEAD, though: a
  `web/`-only deploy moves the VM's files to a new commit without
  restarting the bot, and a crash after it, running the same code,
  would otherwise ask every open page for a reload.
- Reading the version runs `git log` once at startup, on the VM's
  checkout. If git refuses (no git, or a checkout it won't trust for the
  service's user), `/health` names no version and pages never ask; the
  bot logs it.
- A page open across a site-only publish isn't told: it keeps its own
  files, which still work with the unchanged bot, and gets the new ones
  on its next load. If that proves wrong (a fix to the page that open
  pages should pick up), the site's build commit could be published
  beside the files and compared the same way, against the first one seen.
- It asks after any bot deploy, also one whose API didn't change: a
  reload more than needed, not a page failing quietly.
- The page checks `/health` every 30 s, which the visitor limit leaves
  out (`src/dashboard/app.ts`), so it costs no member's requests.
- 0019's status is "superseded in part by 0022 (a reload when the bot's
  version changes under an open page)", in the index too.
