# 0029: Commands defined per server, as an automation's trigger

Status: Proposed · 2026-12-11

## Context

Every command the bot has is one file under `src/<area>/commands/`
(AGENTS.md), registered globally by the deploy
(`src/deploy-commands.ts`, a bulk overwrite of the application's global
commands): `/reminder`, `/remindme`, `/recruit`, `/minecraft`,
`/collection`, `/collectionadmin`. A server can't add one of its own.

[Decision 0028](0028-automations-as-a-typed-json-spec.md) made
automations a typed spec (trigger, conditions, steps) built by admins
in `/app`, and left command triggers for after the member triggers and
role steps (R6, #177), with a record of their own, since they add a
second way commands exist. The owner's idea (2026-12-10): an admin
defines a command on the dashboard, `/joinfc` say, and using it runs an
automation, as MEE6's custom commands do. The plan's "Slash commands as
a trigger" ([`plans/role-automations.md`](../plans/role-automations.md#slash-commands-as-a-trigger))
sketched it; its uses: `/joinfc` giving the member a role, `/rules`
replying with text, `/checkin-done` taking the Guest role off.

What Discord gives (its application commands docs, read 2026-12-11):

- **Guild commands** belong to one server and show there at once;
  global ones can take a while. An app may have 100 slash commands per
  server, and 200 command *creates* a day per server (error 30034 past
  it). A bulk overwrite of one server's commands replaces only that
  server's list; the docs say, for the global overwrite, that only
  commands that don't exist yet count as creates, and say nothing for
  the guild one.
- The `bot` scope includes `applications.commands`, so every server the
  bot is in lets it register guild commands; they go when the bot
  leaves.
- An app may have a global and a guild command with the same name; the
  docs don't say how Discord shows them (the plan expected both in the
  picker, which would confuse members; not tried). discord.js tells them apart:
  `interaction.commandGuildId` is the server's ID for a guild command,
  null for a global one.
- Names are 1 to 32 characters, lowercase letters, digits, `-` and `_`
  (with other scripts' letters); descriptions 1 to 100.
- `default_member_permissions` hides a command from members without the
  permissions it names (`"0"`: admins only); admins can still set
  overrides per command in Server Settings → Integrations.
- An interaction must be answered within 3 seconds; its token then
  works for 15 minutes.

The options weighed:

**Where a command is defined.**

| Option | For | Against |
|---|---|---|
| **In the trigger** (`command_used` holds the name, description and who may use it; recommended) | One thing to build, edit, switch off and delete; no second table or page; the spec's validator covers it | One command runs one automation (a sequence is its steps, so little is lost) |
| A table of commands, triggers pointing at one by ID (the plan's `commandId`) | Several automations per command | A second thing to keep in step: deleting a command used by automations, a command with none, ordering several runs' replies to one interaction |

**How they reach Discord.**

| Option | For | Against |
|---|---|---|
| **Bulk overwrite of the server's guild commands when its set changes** (recommended) | One request makes Discord match the database exactly, so drift (a failed request, a command deleted by hand) is mended by the next sync; no Discord IDs to store | If unchanged commands count as creates in a guild overwrite (undocumented), each sync spends up to 25 of the 200; skipped when nothing changed (below), so it takes 8 edits in a day to reach it |
| Create, edit and delete one command at a time | Spends a create only on a new command | Stores each command's Discord ID and keeps it right; drift isn't mended |
| Register every server's commands on startup | Simple | A restart loop or a busy deploy day spends creates for nothing |

**How a use is routed.** By `commandGuildId` (recommended): a guild
command is always a server's automation, a global one always a file in
`src/`, whatever their names. Looking the name up among the bot's own
commands first (the plan's sketch) would run the bot's command for a
server's command of the same name.

## Decision

A command defined per server is an automation's trigger:
`{ kind: 'command_used', name, description, access }`, the name unique
in its server and refused when it is one of the bot's own commands. The
bot registers a server's switched-on command automations as its guild
commands by one bulk overwrite whenever that set changes (create, edit
of the trigger, switch, delete), skipping a sync when what Discord was
last sent is unchanged. A sync that failed on a network error or a
5xx is tried again at the next poll; one Discord refused (a 429 waits
its `retry_after`, the daily limit, 30034, a day) waits that long, so a
server past its limit isn't asked again every minute.
`interactionCreate` sends a guild command to the automations and a
global one to `src/`. Every use is answered: one that starts no run (a
condition fails, the member's run is under way, the automation is
paused or over its rate cap) gets a fixed ephemeral line at once;
otherwise the interaction is deferred, ephemeral or not as the
automation's first `reply` step says (ephemeral when it has none), the
steps before the first `wait` run then and there in the handler, and a
run that ends without replying (a `check` failed, or no `reply` step)
edits the deferral to a fixed line. `reply` steps may come only before
the first `wait`; what follows a wait is stored and resumed by the
scheduler like any run.

**Why:** TODO(Alex)

## Consequences

- AGENTS.md's "one file per command" stays true of the bot's own
  commands; the R7 code PR adds that a server's commands are data, in
  `src/automations/`, and never in the deploy's registration.
- The deploy and the bot never touch each other's commands: the deploy
  overwrites global commands, the bot each server's guild commands.
- A server's command names can't clash with the bot's own today; a new
  global command added later could clash with an existing one. Routing
  by `commandGuildId` keeps both working, and the page marks the clash
  so the admin renames theirs.
- A switched-off automation's command is removed from the server, so
  members don't see a command that does nothing; switching it on
  registers it again (a create, against the 200).
- Who may use one: `access` is everyone, or Administrators only
  (`default_member_permissions` `"0"`, which hides it from the rest).
  That is Discord's Administrator permission, not the bot's admins of
  [decision 0025](0025-server-settings-admin-and-moderator-roles.md):
  a member with an admin role but not Administrator doesn't see it.
  0025's admin roles, and finer rules, are the automation's conditions
  (`has_roles`) or Discord's per-command overrides in Integrations. A
  member who fails a condition gets the fixed line and nothing runs.
- Every use is answered, so members never see "The application did not
  respond": deferring gives 15 minutes, far more than the steps before
  a wait take. The token is only ever in memory, in the handler: a
  `reply` after a `wait` is refused on save (the token would be gone
  or lost to a restart); a `post` does that job. A restart in the
  seconds between the deferral and the reply (a deploy's SIGTERM) leaves
  that one use showing Discord's failure; its run, stored before the
  steps start, carries on from the poll.
- The deferral's visibility is fixed when it's sent, so the first
  `reply` step decides it; later `reply` steps are follow-ups with
  their own `ephemeral`.
- Uses count against the automation's rate cap (decision 0028) and the
  bot's per-user cooldown, keyed by server and name for a server's
  command so it never shares a bucket with a global command of the same
  name; a command can't be used to flood a channel.
- Syncing needs no new permission or scope (the `bot` scope includes
  it). It fails where Discord refuses (the daily limit, an outage): the
  page shows the server's commands as not yet updated, and the
  scheduler tries again.
- A trigger's name, description and access become a generated column
  for the unique name and a sync record per server: an additive
  migration (decision 0002).
- Commands take no options for now (no `/givefc @member`); options,
  and user or message context-menu commands, are later kinds of the
  same trigger.
- Guild commands work only in their server, not in DMs, which suits
  automations: every step acts on a server.
