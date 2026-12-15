# 0035: Threat model and limits of automations

Status: Accepted · 2026-12-14

## Context

[Decision 0028](0028-automations-as-a-typed-json-spec.md) (accepted
2026-12-10) made automations one area, `src/automations/`: a typed JSON
spec per rule (a member trigger, conditions, up to ten steps that wait,
check, post, give or take roles), runs stored between steps, built by a
server's admins on `/app`. It relies on the Server Members intent
([decision 0027](0027-server-members-intent.md)). It shipped in #170 to
#177, with the routes moved out of `dashboard/app.ts` in #184.

0028 names several guards in its Consequences, but has no threat model
and no "revisit when". The owner's weekly status report for 2026-12-07
to 2026-12-14 noted the gap. An accepted record isn't rewritten
(`docs/decisions/README.md`), so this one adds both, from the code as
merged. Nothing here changes code.

## Decision

Automations are judged against the threat model below, which adds to
0028 without superseding it. The table describes the code as merged;
these six changes close the rows they name, each in a follow-up PR of
its own, in the order the owner picks (none is made here):

1. **A run re-checks its author.** Before a role step, the runner
   checks that the admin who saved the automation could still give or
   take its roles (`canManageRole`), not only Discord's hierarchy for
   the bot. If they no longer can (demoted, left the server), the
   automation pauses, as a Discord refusal does, for an admin to
   resume, which checks the spec against that admin. Closes "Role
   escalation"'s demoted-admin gap.
2. **Steps refuse dangerous roles.** A role step can't give or take a
   role carrying Administrator, Manage Roles or Manage Server, or one of
   0025's admin or moderator roles, whoever saves it and wherever the
   role sits in the hierarchy. A role's permissions and the tiers can
   change after saving, so this is checked on save, on switching on,
   and before each role step.
3. **Switching on refuses every problem.** The `/enabled` route refuses
   whatever `problemWithServer` finds, not only `role-not-yours`, and
   checks channels as a save does. Closes the gap where a lower admin
   resumes a higher admin's automation that a deleted role paused.
4. **A cap per server.** At most 20 runs started a minute in a server,
   across all its automations. Runs past it are queued, not dropped as
   today: stored like any run (a row in `automation_runs`) and started
   in a later minute with room, oldest first. A run still queued 30
   minutes after its trigger is dropped, and the server's moderators
   are told, so a person does by hand what the automation didn't (a
   `wait` step's time doesn't count: only the time spent queued). It
   replaces the per-automation cap of 30, which a lower per-server cap
   makes moot.
5. **Dropped runs alert the moderators.** The bot posts the alert in a
   staff alerts channel, a new server setting that admins choose on
   the settings page, beside the notices channel. The notices channel
   isn't used, as it tells members about their own data (decision
   0024) and may be one they all read. The alert:
   - pings 0025's moderator roles, and no one else
     (`allowedMentions` with those roles only; the members it names
     are shown, not pinged);
   - says which automation, the members it didn't reach, and what its
     remaining steps would have done (the roles to give or take, the
     posts), as a call to do those by hand;
   - links to the automation on `/app`;
   - is one message per automation per poll, whatever the number of
     runs dropped, naming members until Discord's 2000 characters run
     out and then "and N more".

   With no alerts channel set, or one the bot can't post in, the alert
   is logged and the automations page shows the dropped runs' count,
   with a prompt to choose the channel.
6. **Fewer automations, fewer switched on.** At most 20 automations a
   server (down from 25, `MAX_AUTOMATIONS_PER_GUILD`), of which at most
   10 switched on; the rest stay saved and off, without having to be
   deleted. A server already past either limit keeps what it has but
   can't add or switch on another until it's under.

**Why:** An automation shouldn't let an admin do through the bot what they couldn't do by hand. As the bot grows past servers of friends, a lower admin resuming a higher admin's automation is the case that breaks that. Therefore, a run should re-check that the admin who saved it could still give its roles. Steps should also refuse roles with Administrator, Manage Roles, Manage Server, and 0025's admin and moderator roles beyond Discord's hierarchy. Switching an automation on should refuse every problem `problemWithServer` finds, and check channels too. Due to risk of raids, there should be a cap of at most 20 automation runs a minute per server. A limit of 20 automations per server should be set, but only 10 can be active, the rest should remain off without needing deletion.

## Threat model

Assets: the server's roles (above all those carrying Administrator, or
named as admin or moderator roles by
[decision 0025](0025-server-settings-admin-and-moderator-roles.md)),
the channels the bot posts in, members' IDs and role holdings in
`bot.db`, and the bot's standing with Discord (rate limits, the
privileged intent).

Actors and trust boundaries: the server's admins (`tiersOf`,
`src/settings/tiers.ts`: the owner, Administrators, admin roles, and
Manage Server if counted; no one in timeout) are trusted to build
automations, within what Discord lets each of them do. Members are
untrusted: they trigger runs by joining and by roles others give them,
and a raid is many of them at once. Other bots' role changes count as a
person's (0028). The browser is untrusted past the `/api/` guards. The
bot holds Manage Roles, so the real boundary is Discord's role
hierarchy, which binds the bot like any member.

| Threat | Mitigation in the code | Residual risk |
| --- | --- | --- |
| Role escalation through the bot: an admin automates giving a role they couldn't give by hand | On save, every role a step gives or takes must be one the admin could manage: the owner any, others Manage Roles and the role below their highest, never `@everyone` or an integration's (`canManageRole`, `problemWithServer`, `src/dashboard/automationsApi.ts`; #174, #177). An edit by another admin re-checks the whole spec against them. Switching on runs the same check (the `/enabled` route, `src/dashboard/automationsRoutes.ts`) but refuses only when its first problem is `role-not-yours`. At run time Discord's hierarchy refuses a role at or above the bot's highest; the refusal pauses the automation (`changeRoles`, `src/automations/runner.ts`) | `problemWithServer` returns its first problem and checks every named role for `unknown-role` first, so a spec that names a deleted role (in a condition, say) and gives a role the admin can't manage is switched on anyway: a lower admin can resume a higher admin's automation that a role deletion paused, and it goes back to giving a role above them. Otherwise checked only when saved or switched on: runs keep giving the role after that admin is demoted or leaves (`created_by` is kept, not re-checked). Only position is compared, not the role's permissions, so an admin with Manage Roles can automate a role carrying Administrator, or a 0025 admin role, below their own highest, as they could by hand (Discord's rule for members; not checked against Discord's docs here). The bot's own position is the ceiling: a server that ranks the bot high lets automations reach that high |
| Loops: role steps that trigger each other | `findLoop` refuses a circle among all of a server's automations, switched off too, on save (`src/automations/loops.ts`, #174). A run started by a bot change carries a depth; past `MAX_CHAIN_DEPTH` (3) it isn't started, logged (`src/automations/memberEvents.ts`, #172). Each automation's checkbox decides whether the bot's changes start it. `@everyone` is left out of members' roles (`memberState`, `src/automations/discordMembers.ts`) | Which change was the bot's is a note kept in memory for 30 s (`src/automations/botChanges.ts`). An update arriving later, or one the restart's catch-up finds, counts as a person's: its depth restarts at 0 and automations with the checkbox off start. Each such restart is still bounded by the rate cap below. An automation that takes and gives back its own trigger role is left to the depth guard |
| Floods: a raid, or a busy role, making many Discord calls | At most 30 runs started per automation a minute, the rest dropped and logged (`MAX_RUNS_PER_MINUTE`, `memberEvents.ts`). One run per member per automation (`UNIQUE`, `src/core/database.ts`); a trigger while it waits is ignored. The runner takes 100 due runs a poll across all servers, one at a time (`RUNS_PER_POLL`, `runner.ts`), and the scheduler skips a poll while the last runs (`src/core/scheduler.ts`). At most 3 posts a run (`MAX_POSTS`, `spec.ts`); posts ping the member alone (`allowedMentions`). A join in screening is a row, no Discord call | The cap is per automation and in memory, reset by a restart: a server's 25 can start 750 runs a minute. No cap per server: one server's backlog is taken soonest-due first and can delay others' runs by minutes. A run of ten role steps of ten roles is 100 requests, queued by discord.js's rate limiter (behaviour under a real raid not checked) |
| Malformed or oversized specs | Bodies over 32 KiB refused (`automationLimit`, `src/dashboard/automationsRoutes.ts`). `parseSpec` (`src/automations/spec.ts`, #171) refuses unknown keys and kinds, checks every limit and Discord ID, and the spec is stored as it rebuilt it. SQLite checks `json_valid` and derives the trigger kind (`database.ts`). Rows that fail on read are skipped and logged, their runs paused (`storage.ts`, `runner.ts`). Roles and channels must be the server's own (`problemWithServer`); a post looks only in its own server's channels. Placeholders are filled in one pass, the server name escaped, cut to 2000 characters (`fillMessage`) | The validator is hand-written, not a schema library: its tests (`test/automations/spec.test.ts`) are the one gate, as 0028 says. A name is free text up to 100 characters, shown in the audit log reason (cut to Discord's 512) |
| Who may edit | All six routes are `admin` in `ROUTE_ACCESS` (`src/dashboard/app.ts`). Every change asks Discord afresh (`freshRights`, decision 0012) and fetches the admin for their roles. Every changing `/api/` request needs the exact Origin or `Sec-Fetch-Site: same-origin` (`app.ts`, decision 0019); 30 requests a minute a user (`rateLimit.ts`). The live stream re-checks the admin each minute and ends when they aren't one. A post in a channel the admin can't view is hidden from them and the page shows the automation as not editable (`asSeenBy`) | Reads use the 30 s answer. The API doesn't refuse a save over it: that admin can send a whole new spec that replaces the hidden step, if their own channels pass `problemWithServer`. Any admin can switch off or delete any automation, including one a higher admin made. Switching on checks roles but not channels, so an admin can switch on a post into a channel they can't view. An admin role without Manage Roles can still post and watch roles |
| Member data from the intent | The intent sends every member's joins, updates and departures; discord.js caches members in memory (0027). Kept in `bot.db`: user IDs of holders of watched roles, members in screening, and runs (step, times, depth); no names. Forgotten when the member leaves (`forgetMember`), the bot leaves (`deleteGuildAutomations`) or the role stops being watched (`forgetUnwatchedRoles`). Logs name IDs only (`memberEvents.ts`, `runner.ts`, `storage.ts`) | These rows go into the encrypted off-VM copies of `bot.db` ([decision 0011](0011-off-vm-backups.md)). The startup catch-up, and a save that watches a new role, fetch every member of the server. A pause reason can hold a deleted role's name, shown to admins. Log retention on the VM not checked |
| A run's state across restarts | Runs are rows in `automation_runs`, advanced after each step, so waits survive restarts and a step done isn't done again (`runner.ts`). A shutdown stops between steps. On ready, each server with automations is caught up: role changes made while down fire, deleted roles pause their automations (`catchUpServer`, `memberEvents.ts`) | A step Discord took whose answer was lost runs again (a second post; a role step is harmless). Joins while down aren't seen. The rate windows and bot-change notes are lost on restart (above). Nothing coordinates a second process on the same token: it would take the same due runs |

## Consequences

- The limits, as merged: 25 automations a server (`storage.ts`),
  names up to 100 characters; 0 to 10 conditions; 1 to 10 steps, at
  most 3 posts, ending in one that does something; 1 to 10 roles a
  list; waits of whole minutes, a year in all; messages up to 2000
  characters (`spec.ts`). After the follow-ups: 20 automations a
  server, 10 of them switched on.
- Runs past the cap wait, about a minute for every 20 runs ahead of
  them, for up to 30 minutes: at most about 600 runs a server, after
  which the oldest are dropped and the moderators alerted. So in a raid
  of 1000 joins, about 400 runs are dropped and a real member who joins
  then is handled by a moderator, not the bot; raiders kicked or banned
  first leave the queue with them (`forgetMember`). At 20 a minute for
  a whole server, an ordinary burst of joins (an event, a link shared
  elsewhere) can queue too, though rarely for 30 minutes. The queue
  lives in `bot.db`, so it survives a restart; time spent down counts
  towards the 30 minutes, so a long outage drops what it held. A chain
  of automations stops at depth 3.
- The alert is how a dropped run is recovered: it works only if an
  admin chose a staff alerts channel and the moderator roles are set
  and can be pinged there (Mention Everyone for the bot, or the roles
  mentionable). Otherwise the dropped runs reach a person only through
  the automations page or the logs. One alert per automation a poll
  keeps a raid to at most 10 messages a minute in that channel, one
  for each automation switched on.
- After the follow-ups, an automation depends on its author: once they
  lose the rights to its roles, it pauses until another admin resumes
  it, and so takes on that admin's rights. Who saved it becomes
  something the page should show.
- Roles carrying Administrator, Manage Roles or Manage Server, and
  0025's admin and moderator roles, can't be automated at all, even by
  the owner: a server that hands out a moderator role on joining, or on
  another role, does it by hand. A role that gains one of those
  permissions later pauses the automations that use it.
- One process on one VM. The scheduler polls every 60 s, so a wait ends
  at the first poll after it's due, later in a backlog of more than 100
  due runs. The cap's windows and the bot-change notes live in that
  process.
- Discord's own limits apply: one request a role change, its rate
  limits queued by discord.js, its hierarchy refusing what the bot
  can't do. A refusal pauses the automation for an admin to resume;
  network errors retry a minute later.
- The guards mostly mirror Discord's (role hierarchy, Manage Roles,
  channel view). The list of dangerous roles, `findLoop`, the depth
  guard and the rate cap are this bot's own, so each needs its own
  tests, and none follows a change in Discord by itself.
- Revisit when: a trigger or step beyond 0028's member ones is planned
  (command or message triggers, DMs, timeouts, kicks), each adding its
  row above; the bot is invited to servers whose owners the owner
  doesn't know; a server grows well past the ~2000 members 0027
  assumed; runs are dropped and alerted outside a raid, or alerts go
  unanswered; a server's normal use hits the 20 or 10 limit; a second process,
  sharding or another host; the audit log is read to tell other bots
  apart; Discord's verification threshold puts the intent under
  review; or an automation gives or keeps a role it shouldn't have.
