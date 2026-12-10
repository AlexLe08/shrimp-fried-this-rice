# 0028: Automations, one typed spec per rule, member triggers first

Status: Accepted · 2026-12-10

## Context

Track E's E2, a check-in posted 30 days after a member takes a role, was
designed as a feature of its own, `/rolecheck`, with its own tables and
due check ([`plans/minecraft-ff14-features.md`](../plans/minecraft-ff14-features.md#e-role-check-in-after-choosing-a-role)).
On 2026-12-10 the owner moved it ahead of Track C and asked for the role
features that could come with it: join roles, and actions when a member
gains a role, with MEE6's Automations as the reference.

[`plans/role-automations.md`](../plans/role-automations.md) (#168)
weighed three options: `/rolecheck` as designed, with each later role
feature on its own; a general automations engine like MEE6's; or member
automations alone (join, gain or lose a role, an optional wait, post or
change roles). The owner chose the general engine for the long term,
with the member automations built first inside its structure, so
nothing is migrated as triggers are added. Their other calls that day:

- automations are built on the dashboard only, and send no DMs;
- each has a checkbox for whether the bot's own changes can trigger it
  (other bots' changes count as people's for now: telling them apart
  needs the audit log);
- waits in minutes, hours or days;
- the spec stored as JSON, after weighing tables per kind, YAML, SQLite's
  JSONB and binary formats;
- command triggers (commands defined per server on the dashboard) after
  the member triggers and role steps.

Message triggers would mean reading channels other than bridges', which
[decision 0006](0006-discord-to-minecraft-chat.md) promises the bot
doesn't.

## Decision

Automations are one area, `src/automations/`. Each is a row holding a
typed spec as JSON: a trigger, conditions that must all hold, and
ordered steps (post, reply, give roles, take roles, wait, check), with
the bot-caused checkbox and a `version` for the spec's shape. SQLite checks the JSON is valid
(`CHECK (json_valid(spec))`) and derives the trigger kind from it (a
generated, indexed column); one validator in code checks its shape on
write and on read. A trigger that passes its conditions starts a run,
stored between steps, so waits survive restarts; the scheduler's check
resumes due runs. Admins build them on an Automations page in `/app`
([decision 0019](0019-dashboard-pages-in-react-at-app.md),
`requires('admin')`, [decision 0025](0025-server-settings-admin-and-moderator-roles.md)).
The first triggers are a member joining (after rules screening) and
gaining or losing a role; the role check-in and join roles are
templates, and `/rolecheck` isn't built.

**Why:** This is a large major feature and doing it right will need more effort, especially if it serves as the foundation for the planned role check-in and other future features. This system should ideally turn planned items into templates instead of code (the check-in, its buttons, repeating it) as well as allow more "features" without needing direct code changes in the repository as its own features, allowing server owners to invite the bot and set up their ideal conditions instead of depending on the developer.

## Consequences

- A new trigger, condition or step is a new kind in the spec, the
  validator, the runner and the page; no migration, and every
  automation gets it.
- SQLite can't check a spec's shape, only that it's JSON: the validator
  is the one gate, so it has its own tests, and a row that fails it on
  read is skipped and logged rather than run. A change to a kind's shape
  bumps `version` and upgrades old specs in code.
- Building an automation needs the dashboard; there's no slash command
  for it, so a server's admins need to reach `/app`.
- A step that gives or takes a role is refused on save unless the admin
  could manage that role themselves (above it, or the owner), so the
  bot can't hand out a role its user couldn't.
- Steps that give or take roles need Manage Roles and the bot above
  those roles. A refusal that won't fix itself pauses the automation,
  shown on the page, as `/recruit`'s follow-ups pause; network errors
  are retried at the next poll.
- With the checkbox on, one automation's role change can trigger
  another: loops are refused when saved and cut off at run time.
- A raid (hundreds joining in a minute) would run "joins → post" once
  each: each automation has a rate cap, runs past it dropped and counted
  on the page, so the bot can't be made to flood a channel.
- Admins write the messages, which may contain `@everyone` or role
  mentions: `allowedMentions` is the member alone, so those show as text
  and never ping, and automations can't be used to mass-ping.
- Join roles wait until the member passes rules screening, since
  Discord lets a member with any role skip it.
- Command triggers add a second way commands exist (defined per server,
  registered as guild commands) beside one file per command; they need a
  record of their own when they're built.
- Message triggers need a record superseding 0006's promise in part
  before any code.
- Features with their own data and commands (reminders, `/recruit`,
  collections, the bridge's relay, Lodestone news) stay their own; some
  may later emit a trigger (the plan's Other features).
- `src/automations/` is a new area: the R-step that creates it adds it
  to AGENTS.md's Architecture rules list of areas.
- Depends on [decision 0027](0027-server-members-intent.md) for the
  member events.
