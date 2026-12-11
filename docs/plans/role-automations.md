# Plan: automations, starting with the role check-in and join roles

The owner's ask (2026-12-10): build the role check-in after onboarding
(Track E's E2 in [`minecraft-ff14-features.md`](minecraft-ff14-features.md#e-role-check-in-after-choosing-a-role)),
and plan the role features that could come with it: join roles, and
actions when a member picks up a role (an automatic message, for
example), with MEE6's Automations as the reference.

## The owner's calls (2026-12-10)

- **Long term, a general automations feature like MEE6's** (option B
  below), with the member automations (option C) built first **inside
  B's structure**, not as a separate feature to migrate later.
- The **Server Members Intent** is switched on for both the production
  and the local-dev applications.
- Each automation has a **checkbox** for whether changes made by the
  bot can trigger it.
- **Dashboard only** to build automations. A slash command as a
  *trigger* (an admin defines `/joinfc`, and using it runs an
  automation) is an idea to explore: see Slash commands as a trigger.
- **No DMs.**
- Waits: the owner asked whether minutes, hours and days would be
  ideal. Yes (see Waits).
- Specs stored as **JSON** (after weighing the alternatives below), the
  checkbox covering **the bot's own changes** for now, and **command
  triggers after R6** (the owner, 2026-12-10, second round).

## What the reference does

MEE6's Automations (its help article, read 2026-12-10; the wiki page
renders client-side and returned nothing, so this list may be partial):

- **Triggers** ("when someone…"): joins the server, gains or loses a
  role, sends, edits or deletes a message, adds a reaction, clicks a
  button.
- **Conditions** ("if…"): has one of these roles, the message contains
  these words, it happened in these channels or categories.
- **Actions** ("then…"): give these roles, send a message in a channel
  (with a `{user}` variable), reply, delete a message.
- Its limits: no DMs from automations; actions by bots (MEE6 included)
  never trigger one; the article suggests adding delays between actions
  for rate limits, but documents no delay action or its longest wait.

Dyno and Carl-bot give join roles the moment someone joins, which skips
the server's rules screening (below).

## What Discord gives us

Verified 2026-12-10 unless marked:

- [Guild resource](https://docs.discord.com/developers/resources/guild):
  a member's `pending` is "whether the user has not yet passed the
  guild's Membership Screening requirements", always present in
  `GUILD_` events; passing it is a member update with `pending` false.
  Member flags: `DID_REJOIN`, `COMPLETED_ONBOARDING`,
  `STARTED_ONBOARDING`, `BYPASSES_VERIFICATION`. An onboarding option's
  `role_ids` are "assigned to a member when the option is selected".
  Adding a role needs **Manage Roles**.
- Giving a member any role **skips** rules screening (Discord's FAQ,
  quoted in its support forum: "Granting a role to a new member will
  bypass this requirement"). So a join role waits for `pending` false.
- [Application commands](https://docs.discord.com/developers/interactions/application-commands):
  "Guild commands update **instantly**"; an app may have as many guild
  commands per server as global ones (100 chat-input); "a global rate
  limit of 200 application command creates per day, per guild"; a global
  and a guild command may share a name.
- [Audit log](https://docs.discord.com/developers/resources/audit-log):
  a `MEMBER_ROLE_UPDATE` entry's `user_id` is the "User or app that made
  the changes" (nullable); reading it needs **View Audit Log**; a
  `GUILD_AUDIT_LOG_ENTRY_CREATE` gateway event fires per entry.
- **Onboarding, tried in R1** (2026-12-10, the dev application,
  logging raw gateway packets): a role ticked in the member list arrives
  as `GUILD_MEMBER_UPDATE` at once, and discord.js emits
  `guildMemberUpdate` for the uncached member, its old member partial.
  Completing onboarding for real arrives as a member update with the
  `COMPLETED_ONBOARDING` flag set (`pending` false), carrying the roles
  its options give. Previewing the server as a role changes nothing on
  the member and sends nothing. So a later "completed onboarding"
  trigger is possible, read from that flag.
- **Unverified:** that event's intent (believed `GuildModeration`, not
  privileged); whether a role picked partway through onboarding arrives
  before it completes, in an update of its own (automations don't depend
  on it: "gains a role" fires on whichever update brings the role); the
  role hierarchy rule (a bot gives or takes only roles below its
  highest, never managed roles). Each is checked on the dev server in
  the PR that needs it.

## The options, and why C fits inside B

**A.** `/rolecheck` as Track E designed it, each later role feature on
its own. Not taken: every feature would get its own tables, events and
due check, and the check-in would be migrated when automations come.

**B.** A general automations engine: any trigger, conditions, a list of
steps. The owner's long-term choice.

**C.** Member automations: join, gain or lose a role, an optional wait,
post or change roles.

C is B with fewer kinds of trigger and step filled in. If the structure
is B's from the first PR (typed triggers, conditions and an ordered
list of steps, with waits as a step), C is its first slice and nothing
is migrated when message, reaction, button or command triggers arrive:
each is a new kind in the same tables, the same runner and the same
page. What would *not* fit is C's earlier shape (one trigger, one wait,
one action in fixed columns), so that shape is dropped.

## The structure

```
 gateway events, interactions,          ┌──────────────┐
 the scheduler's 60 s check     ──────► │ trigger kinds │  normalise into an AutomationEvent
                                        └──────┬───────┘
                                               ▼
                       automations of that kind in that server, enabled,
                       passing their "caused by the bot" checkbox
                                               ▼
                                 conditions (all must hold)
                                               ▼
                    a run: steps in order, persisted between steps
                    post · reply · give roles · take roles · wait · check
```

### An automation

One row per automation. Its **trigger kind** is a column (the event
handlers look automations up by server and kind); the rest is a
**typed JSON spec**:

```ts
type AutomationSpec = {
	version: 1;
	trigger: Trigger;               // discriminated union on `kind`
	conditions: Condition[];        // all must hold when it fires
	steps: Step[];                  // run in order
	botChangesTrigger: boolean;     // the owner's checkbox
};

type Trigger =
	| { kind: 'member_joined' }                  // after screening (C)
	| { kind: 'role_gained'; roleId: string }    // (C)
	| { kind: 'role_lost'; roleId: string }      // (C)
	| { kind: 'command_used'; name: string; description: string; access: 'everyone' | 'administrators' } // R7, decision 0029
	| { kind: 'message_sent'; channelIds: string[]; contains?: string[] } // later, needs a decision
	| { kind: 'button_clicked'; panelId: string; buttonId: string };      // later

type Condition =
	| { kind: 'has_roles'; roleIds: string[]; match: 'any' | 'all' }
	| { kind: 'lacks_roles'; roleIds: string[] }
	| { kind: 'is_bot'; value: boolean }         // Discord's own flag on the account
	| { kind: 'in_channels'; channelIds: string[] };                     // for message and command triggers

type Step =
	| { kind: 'wait'; minutes: number }
	| { kind: 'check'; condition: Condition }    // stop the run if it fails
	| { kind: 'post'; channelId: string; message: string }
	| { kind: 'reply'; message: string; ephemeral: boolean }             // command and button triggers
	| { kind: 'add_roles'; roleIds: string[] }
	| { kind: 'remove_roles'; roleIds: string[] };
```

The check-in is then a template:

```
trigger:  role_gained Guest
steps:    wait 30 days → check has_roles Guest → post #check-ins "{user}, it's been {days} days…"
```

and a join role is `member_joined → add_roles Member`.

**How the spec is stored: JSON, checked twice.** Trigger, condition and
step kinds will keep growing (that's B). The alternatives weighed with
the owner:

| Format | For | Against |
|---|---|---|
| **JSON in a `TEXT` column** (chosen) | Native to TypeScript (`JSON.parse`, no dependency); SQLite reads it (`json_extract`, `json_valid`); a new kind is code, not a migration; the `/app` page sends and receives it as is | SQLite checks only that it's JSON, not its shape |
| Tables per kind (`automation_steps`, `automation_conditions`, …) | The database enforces every field; foreign keys to nothing else, though (role and channel ids are Discord's) | A migration and a join per new kind; reading one automation is several queries; ordering steps is a column to keep right |
| YAML | Easier for people to write by hand, with comments | Nobody writes it by hand here: the page builds it. Needs a parser, a runtime dependency (the owner's call); SQLite can't read it; YAML's implicit typing turns `no` or `010` into other values. Its one real use would be exporting automations to share between servers, where JSON does as well |
| SQLite's JSONB (binary JSON, available in the bundled 3.53.4) | Faster to read inside SQL, a little smaller | The engine parses each spec in JavaScript anyway, so it saves nothing here; harder to read in the `sqlite3` shell when debugging the VM's `bot.db` |
| MessagePack or another binary format | Smaller | A dependency, unreadable in the shell, no gain at a few dozen rows per server |

What makes JSON safe enough, tried on the bundled SQLite 3.53.4
(2026-12-10):

- `CHECK (json_valid(spec))` makes SQLite refuse malformed JSON itself.
- `trigger_kind` is a **generated column** (`json_extract(spec,
  '$.trigger.kind')`) with an index, so the lookup column can't drift
  from the spec.
- One hand-written validator in `src/automations/spec.ts` checks every
  spec's shape on write (the API answers 400 with the field at fault)
  and on read (a bad row is skipped and logged, not run). Hand-written,
  since a validation library would be a runtime dependency (the owner's
  call). `version` lets a later shape be upgraded in code.

### Runs

A trigger that passes its conditions starts a **run**: the event's
context (member, role, channel, command), the step it's on, and when
it's due. Steps run straight through until a `wait`, which stores the
due time; the scheduler's 60 s check picks up due runs (AGENTS.md's
scheduler rules: one failed run doesn't stop the batch). So a 30-day
wait survives restarts and deploys, as E1's follow-ups do.

- A run whose member has left ends quietly (rows go on
  `GuildMemberRemove` too).
- One automation runs at most once per member at a time: a second
  trigger while a run is waiting is ignored, so re-adding a role doesn't
  stack check-ins. Removing and re-adding after the run ended starts a
  new one (Track E's rule).

### Failures

- **Refusals that won't fix themselves** (channel gone, Missing
  Permissions, a role above the bot's): the automation pauses with the
  reason, shown on the page, as E1's follow-ups pause; its waiting runs
  stay and continue once it's resumed. Never retried every poll.
- **Network errors and 5xx**: the step is retried on the next poll.
- Per-member refusals don't pause the automation: the run ends,
  logged on the run.

### Waits

Minutes, hours or days, chosen with a unit picker on the page and stored
as minutes; at least 1 minute, at most 365 days. It's worth offering all
three: it costs one number column whatever the unit, and short waits
have uses ("joined 10 minutes ago and still has no role: post a nudge").
What the page says plainly: a wait ends at the next 60 s poll, so a
1-minute wait takes 1 to 2 minutes. An automation's waits together
are capped at 365 days.

### Detecting member triggers

- **Joined**: `GuildMemberAdd` when not `pending`, otherwise the update
  that clears `pending`, so join roles respect screening. Fires again if
  they leave and rejoin.
- **Gained / lost a role**: discord.js knows a member's old roles only
  if it had them cached, so the engine keeps its own record of **who
  holds each watched role** (a role some automation triggers on,
  switched on or not, so the record stays right while one is off):
  `automation_role_holders`. A member update compares the member's
  roles with that record, and the difference is the event. One record
  per role, shared by every automation watching it.
- **Startup catch-up**: when ready, fetch each server's members once
  (one request per 1000; up to about 2000 members per server,
  the owner, 2026-12-05) and compare with the record, so roles picked
  while the bot was down still trigger. An automation's "run for
  changes made while the bot was offline" is on by default.
- **Turning an automation on** doesn't fire it for everyone who already
  holds the role: the record is filled for current holders first
  (Track E's `enabled_at` reasoning).
- `Partials.GuildMember`, so an update for an uncached member still
  arrives as `guildMemberUpdate` (Track E, checked in discord.js
  14.27.0).

### The "caused by the bot" checkbox

A member update doesn't say who made the change. Two ways to know:

- **The bot's own changes** (recommended now): when a step gives or
  takes a role, the runner notes it (server, member, role, add or
  remove) for 30 s, and the update that follows is marked as caused by
  the bot. Exact, free, no new permission. With the checkbox off, those
  events don't trigger this automation. Changes by *other* bots count
  as a person's, which the page says.
- **Any bot's changes**, through the audit log: View Audit Log, and the
  audit log entry event (its intent unverified, above), to learn who
  made each role change. It costs a permission servers must grant and
  matching entries to updates as they arrive in either order. A later
  step, if the owner wants "ignore Carl-bot's roles" too.

**A role marking other bots** (the owner's idea, 2026-12-10) answers a
different question. Discord already marks every bot account (`bot` on
the user, set by Discord), so the bot knows *who is a bot* without a
role; what a member update lacks is *who made the change*, and a role on
the bot that made it doesn't travel with the update. Only the audit log
says that. What the `bot` flag does give is the `is_bot` condition:
"joins → give Member" can skip bot accounts, and the join role template
does by default, as most servers want.

With the checkbox on, chains work ("joins → give Guest", then "gains
Guest → check-in in 30 days"), so loops are guarded twice:

- **On save**, the page refuses an automation that, with the others
  whose checkbox is on, could give and take the same role in a cycle
  (a graph check over one server's automations).
- **At run time**, an event carries how many automations led to it; past
  3 it's dropped and logged.

### Slash commands as a trigger

Explored on 2026-12-10 (below); designed for R7 in
[decision 0029](../decisions/0029-commands-defined-per-server.md)
(Proposed, 2026-12-11), which settles what this sketch left open: the
command is defined in the trigger (no table of commands), a bulk
overwrite per server when its set changes, routing by
`commandGuildId` rather than by name, and every use answered.

The owner's idea: an admin defines a command on the dashboard, and
using it runs an automation. MEE6 has the same idea as custom commands.

- **How**: the bot registers the server's defined commands as **guild
  commands** (`guild.commands.set`), which appear at once. Its own
  commands stay global and registered by the deploy; the two never
  touch, since a guild bulk overwrite covers only that server's guild
  commands. `interactionCreate` routes a name it doesn't know as a
  global command to the server's automation commands.
- **Uses**: `/joinfc` giving the invoker a role, `/rules` replying with
  text, `/checkin-done` taking the Guest role off.
- **Limits**: up to 100 per server (fewer in practice: cap at 25), 200
  creates a day per server, so the bot syncs a server's commands only
  when they change, not on every startup. Names may not clash with the
  bot's own global commands (both would show, which confuses members).
- **Who may use one**: the command's default member permissions, chosen
  on the page, and Discord's own per-command overrides in Server
  Settings → Integrations.
- **Why later**: it adds a second way commands exist (today they're one
  file each under `src/<area>/commands/`, AGENTS.md), so it needs a
  decision record of its own, and the member triggers come first.

### Message, reaction and button triggers (later)

- **Message sent**: decision 0006 promises the bot reads only bridges'
  chat channels. A message trigger limited to channels an admin picks
  for it keeps that promise's spirit (opted in per channel, as a bridge
  is), but changes its wording, so it needs a decision record
  superseding 0006's line, before any code.
- **Button clicked**: a panel message with buttons (button roles), posted
  by the dashboard. Interactions only.
- **Reaction added**: needs the `GuildMessageReactions` intent (not
  privileged). Button roles cover the same need better.

### Who sets them up, and where

- A new **Automations** page under `/servers/:guildId` in `/app`
  (decision 0019), `requires('admin')` (decision 0025), access checked
  fresh on every change (decision 0012), the page's stream told of
  changes (decision 0020). JSON under
  `/api/servers/:guildId/automations`.
- Templates to start from: role check-in, join role, role message. As built in R5b: the role check-in, a welcome (standing in for a role message: a join's post), and a blank one; the join role comes with R6's role steps.
- A step that gives or takes a role is refused unless the admin could
  manage that role themselves (above it, or the owner), so the bot
  can't hand out a role its user couldn't.
- Warns, and still saves, when the bot lacks a permission or sits below
  a role; shows paused automations with the reason.
- Messages take `{user}`, `{role}`, `{server}` and `{days}` (the wait),
  and may include `<id:customize>` (Channels & Roles, verified
  2026-11-20 in Track E). `allowedMentions` is the member alone, so an
  `@everyone` or role mention an admin writes shows as text and never
  pings (decision 0028).
- No slash command to build or list automations (the owner's call).
  E2's planned `/rolecheck` is replaced by the check-in template.

### Storage (a new area, `src/automations/`)

As built, the tables differ from this sketch (the roadmap's R2 and R3a
Done entries): no foreign keys; `automations` has a `name_key`;
`automation_runs` has no `context` or `depth` yet (R6 adds `depth`, a
new migration) and its `due_at` is always set; R3a adds
`automation_watched_roles` (which roles are seeded) and
`automation_pending_members` (joins waiting on rules screening).

One migration (pre-release, decision 0003; additive anyway):

```sql
CREATE TABLE automations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,
    spec TEXT NOT NULL CHECK (json_valid(spec)), -- AutomationSpec, shape validated in code
    trigger_kind TEXT GENERATED ALWAYS AS (json_extract(spec, '$.trigger.kind')) VIRTUAL,
    enabled INTEGER NOT NULL DEFAULT 1,
    paused_reason TEXT,              -- set when a refusal paused it
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX automations_by_trigger ON automations (guild_id, trigger_kind);

CREATE TABLE automation_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    automation_id INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    context TEXT NOT NULL,           -- the event's ids, as JSON
    step INTEGER NOT NULL,           -- the next step to run
    due_at INTEGER,                  -- set while waiting
    depth INTEGER NOT NULL DEFAULT 0 -- automations that led to it (loop guard)
);
CREATE UNIQUE INDEX automation_runs_one_per_member ON automation_runs (automation_id, user_id);
CREATE INDEX automation_runs_due ON automation_runs (due_at) WHERE due_at IS NOT NULL;

CREATE TABLE automation_role_holders (
    guild_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (guild_id, role_id, user_id)
);
```

A finished run is deleted (the page shows waiting runs, not history; a
history is a later candidate). Rows go with the member
(`GuildMemberRemove`) and the server (`GuildDelete`); a deleted role
pauses the automations naming it (`roleDelete`, as collections and
settings do), and drops its holders. Limits in `storage.ts`: 25
automations per server, 10 steps each, 2000 characters per message
after placeholders.

## Other features: automations or their own?

The owner asked which features, built or planned, would be better as
automations (2026-12-10). The test: an automation fits when the feature
is "on an event, maybe after a wait, check something, post or change
roles", configured per server by admins, with no state of its own
beyond a run. A feature with its own data, commands members use, or a
real-time path stays its own, and can still *feed* automations a
trigger later.

**Better as automations:**

- **E2's role check-in**: a template (above).
- **E3's buttons on the check-in** ("Still a guest", "Joined the FC"):
  a `post` step with buttons, each click a `button_clicked` trigger with
  `add_roles`/`remove_roles` steps. Button triggers are planned anyway,
  so E3 needs no code of its own.
- **E-later's repeat of the check-in** while someone is still a Guest: a
  `repeat` step (back to step N while a `check` holds), the one new step
  kind it needs. Capped, so a run can't loop forever.
- **Welcome and role messages**: not on the roadmap, but the most common
  use of the bots the owner named; `member_joined → post`.

**Stay their own, possibly feeding a trigger later:**

- **Reminders (`/reminder`, `/remindme`)**: their own data (labels,
  snoozes, the status embed, the master switch) and commands members
  depend on; `/remindme` is a DM, out of scope here. A `schedule`
  trigger ("every Monday at 18:00, post") could come later for
  dashboard-built posts, without moving reminders onto it.
- **`/recruit` (E1)**: tracks in-game names with no Discord member, so no
  member event to trigger on. Stays.
- **Collections and their notices (B7, decisions 0023 and 0024)**: their
  own data and rules about who is told what. Stay. The Later item about
  telling members of other moderator actions stays theirs too.
- **The Minecraft bridge's chat relay**: real time, both ways, with its
  own catch-up (decision 0010); not an automation. Its **server state**
  (decision 0015) could be a later trigger, "the Minecraft server went
  down → post in #mods, ping @Admins", which the bridge doesn't do today
  beyond its ⛔ in the chat channel.
- **Lodestone news and maintenance events (Track C)**: its own polling,
  storage and de-duplication. Built as planned, it could later emit a
  `lodestone_posted` trigger, so a server can route news by category
  through conditions ("maintenance → post in #announcements and ping
  @FC") instead of Track C growing options for each case.
- **Attachments on reminders**: a reminders feature; stays.

Each "later trigger" above is a new kind in the same structure, planned
in its own section when it's taken up.

## Suggested pull request order

Each passes `scripts/check.sh` on its own.

1. **R0, decision records** (docs only): the `GuildMembers` intent and
   `Partials.GuildMember` (Track E's planned record,
   [0027](../decisions/0027-server-members-intent.md)); automations with
   a typed JSON spec, replacing E2's `/rolecheck`
   ([0028](../decisions/0028-automations-as-a-typed-json-spec.md)).
   Each Why left as `TODO(Alex)`.
2. **R1, the intent**: `clientOptions.ts` requests `GuildMembers` with
   `Partials.GuildMember`; README's Local Setup and
   `ORACLE_CLOUD_DEPLOYMENT.md`'s privileged intents; a login refused
   for a disallowed intent (close code 4014) logged as a line naming the
   switch (decision 0027). Tried on the dev
   application (the login, and a logged member update when an onboarding
   option is picked). Both switches are on (the owner, 2026-12-10).
   Restarts the bot.
3. **R2, the spec and storage**: the migration, `spec.ts` (types and
   validator), `storage.ts`. No behaviour change.
4. **R3, the runner and member triggers**, in two PRs:
   - **R3a, member events**: role gained and lost, joins after
     screening, the holders record with its silent seeding, startup
     catch-up, members leaving, a deleted role or server, and the rate
     cap per automation (runs past it dropped and logged, so a raid
     can't flood a channel; decision 0028). Its output is a run started.
   - **R3b, the runner**: runs carried through `wait`, `check` and
     `post`, the due check in `ready.ts`'s list, refusals pausing an
     automation. Tested through `startScheduler` with fake timers and
     fake members.

   The bot-caused marker and depth guard move to R6: only a step that
   gives or takes a role makes a change the bot could trigger on.
5. **R4, the API** (built; the owner's calls of 2026-12-10: an edit to
   the trigger or steps ends the runs under way, a run posts at most 3
   times, and a post in a channel the admin can't view is hidden from
   them): list, create, edit, toggle, delete; the validator,
   the role check (the loop check moved to R6, with the steps that can
   loop); `ROUTE_ACCESS`'s tests. From R3a's
   review: a save that starts watching a role seeds it (fetch the
   members, then `catchUpServer`), else its events count only after the
   next restart; each channel and role must belong to the server, and
   @everyone (the server's own ID) is refused as a role.
6. **R5, the page** (built), in two PRs: R5a, the list (read, switch, delete, live), reached by its address; R5b, the editor and templates, with the navigation's link: Automations in `/app`, with the check-in template.
   Publishes the site. **E2 is usable here**; README's Features and the
   roadmap's Done entry.
7. **R6, role steps** (built, one PR, the owner's call of 2026-12-10;
   the loop check counts every automation of the server, switched off
   too, so switching one on can't close a loop): `add_roles` and `remove_roles`, the bot-caused
   marker and depth guard, the loop check on save (from R4), the page
   saying whether the bot can give each role (`botCanGive`, from R4's
   review), the Manage Roles warnings, the join role
   template (the join trigger itself comes in R3a). **Join roles are
   usable here.**
8. **R7, command triggers** (the owner's call: after R6), with
   `reply`, in four PRs:
   - **R7a, the record** (docs only):
     [decision 0029](../decisions/0029-commands-defined-per-server.md),
     its Why left as `TODO(Alex)`.
   - **R7b, the spec and the sync**: `command_used` and `reply` in
     `spec.ts` (a name not the bot's own, `reply` only before the first
     `wait`), the migration (a generated, uniquely indexed command name
     and a sync record per server), the bulk overwrite on change with
     its skip and retry, AGENTS.md's Commands rule. Tried on the dev
     application: whether a guild overwrite counts unchanged commands
     as creates (Discord's docs don't say), and how a guild command
     with a global one's name shows. Restarts the bot.
   - **R7c, the use**: `interactionCreate` routing by
     `commandGuildId`, the deferral, the `reply` step, the fixed line
     when nothing replied, the cooldown and rate cap. Tried live on the
     dev application. Restarts the bot.
   - **R7d, the page**: the command trigger and `reply` step in the
     editor, the sync state, a `/rules` template; README's Features.
     Publishes the site. **Command triggers are usable here.**
9. **Later, each with its own plan section or record first**: button
   panels (and with them E3's check-in buttons); the `repeat` step
   (Track E's E-later); the audit log for any bot's changes; message
   triggers (a record superseding part of 0006); run history; the
   triggers in Other features.

## Inputs still needed from the owner

None for R0 to R6. The `repeat` step, a `schedule` trigger and the
bridge and Lodestone triggers above are candidates, each the owner's
call when it's reached.
