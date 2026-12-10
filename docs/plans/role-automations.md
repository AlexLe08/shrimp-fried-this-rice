# Plan: role check-in, join roles, and member automations

The owner's ask (2026-12-10): build the role check-in after onboarding
(Track E's E2 in [`minecraft-ff14-features.md`](minecraft-ff14-features.md#e-role-check-in-after-choosing-a-role)),
and plan the role features that could come with it: join roles, and
actions when a member picks up a role (an automatic message, for
example), with MEE6's Automations as the reference. The Server Members
Intent is already switched on (the owner, 2026-12-10; which applications,
see Inputs).

This plan proposes building E2 as the first use of a small, general
**member automations** feature rather than as a `/rolecheck` of its own,
and says what's in and out of scope. Nothing here is decided until the
owner agrees; the decisions it needs are listed at the end.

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
  never trigger one; the article suggests adding delays between
  actions to avoid rate limits, but documents no delay action or its
  longest wait.

Other common bots (Dyno, Carl-bot) offer join roles that are given the
moment someone joins, which skips the server's rules screening (below).

## What Discord gives us (verified 2026-12-10)

From [Discord's Guild resource](https://docs.discord.com/developers/resources/guild):

- A member's `pending` is "whether the user has not yet passed the
  guild's Membership Screening requirements", always present in
  `GUILD_` events; passing screening is a member update with `pending`
  turning false.
- Giving a member any role **skips** rules screening: Discord's own FAQ
  says so ("Granting a role to a new member will bypass this
  requirement", quoted in Discord's support forum). A join role must
  wait until the member isn't pending, or it defeats the server's gate.
- Member flags: `DID_REJOIN`, `COMPLETED_ONBOARDING`,
  `STARTED_ONBOARDING` (not editable), `BYPASSES_VERIFICATION`.
- An onboarding option's `role_ids` are "assigned to a member when the
  option is selected". **Still unverified:** whether that lands as a
  member update the moment it's picked or when onboarding completes
  (E2 already planned to check this on the dev server; the design below
  works either way).
- Adding a role needs **Manage Roles**. **Unverified this session:** the
  role hierarchy rule (a bot can only give or take roles below its own
  highest role, and never a managed role such as a bot's or a booster
  role) is from Discord's Permissions page, not re-read today; check it
  when building the role actions.
- `GUILD_MEMBER_ADD`, `GUILD_MEMBER_UPDATE` and `GUILD_MEMBER_REMOVE`
  need the privileged `GuildMembers` intent (verified 2026-11-20, in
  Track E). The bot requests it in the same PR that first needs it,
  after the switch is on for both applications (Track E's "Order
  matters").

## The options

**A. Build E2 as planned (`/rolecheck`), and each later role feature on
its own** (join roles as `/joinrole`, a role message as another
command). Smallest first step, already designed. But each feature gets
its own tables, events, due check and commands, and they overlap: a
check-in *is* "member gains a role, wait 30 days, still has it, post a
message". If automations come later, `/rolecheck`'s data and command
would be migrated or kept as a second way to do the same thing.

**B. A general automations engine like MEE6's.** Triggers on messages,
reactions and buttons as well as members. Message triggers mean reading
every message in every channel, which breaks decision 0006's promise
that the bot reads only bridges' chat channels, and puts other people's
chat through rules the owner doesn't control. It's a builder UI with
nested conditions, a large feature on its own, and most of it isn't
asked for.

**C. Member automations: a fixed set of member triggers, one optional
wait, a small set of actions** (recommended). Each automation is one
rule:

> **When** a member *joins* / *gains a role* / *loses a role*
> **after** *nothing* or *N days* (still holding the role, if the trigger was one)
> **then** *post a message in a channel* / *DM them* / *give roles* / *take roles*

The check-in is one of these ("gains Guest, after 30 days, post in
#check-ins"), offered as a ready-made template. Join roles are another
("joins, then give Member"), as is a welcome or role message. It reads
no messages, needs no intent beyond `GuildMembers`, and has one table
for rules, one for members' progress through them and one due check,
whatever is added later.

C costs more than A up front: the settings live on a dashboard page
(a rule doesn't fit in slash command options), and the engine has to
handle chains and failures generally rather than for one feature. It's
the better trade because every later role feature becomes a new
trigger or action, not a new feature, and the schema is cheapest to
shape now, while the bot is pre-release (decision 0003).

## Shape of C

### Triggers

| Trigger | Fires when | Notes |
|---|---|---|
| Joins | A member is in the server and no longer `pending` | On `GuildMemberAdd` if not pending, else on the update that clears `pending`. So join roles respect screening. Fires again if they leave and rejoin. |
| Gains a role | The member holds the role and has no progress row for this rule | State-based, not old-vs-new roles (Track E's reasoning: discord.js only has the old state for cached members). |
| Loses a role | The member has a progress row for this rule's role and no longer holds it | Only members whose gaining the bot saw, or seeded (see Turning a rule on). |

**Not in this plan:** message, reaction and button triggers (option B's
cost, and decision 0006); leaving the server (nothing useful to do to a
member who's gone, except posting in a mod channel, a later candidate).

### The wait

None, or 1 to 365 days (or hours too, if the owner wants it; Inputs).
A delayed rule writes a due row and the scheduler's 60 s check acts on
it, as E1's follow-ups do, so it survives restarts and deploys. When
it's due the bot fetches the member: gone, or (for a role trigger) no
longer holding the role, deletes the row and does nothing.

### Actions

| Action | Needs | When it can't |
|---|---|---|
| Post a message in a channel | Send Messages (and View Channel) there | The channel is gone or refuses the bot: pause the rule (E1's pattern), shown on the page; retried after it's fixed. |
| DM the member | Nothing on the server | They don't accept DMs from the server (Discord error 50007): skip that member, mark it on their row, don't pause the rule. |
| Give roles / take roles | Manage Roles, the roles below the bot's highest | Missing permission or hierarchy: pause the rule, shown on the page. |

- One action per rule at first; several (post *and* give a role) is a
  later step if it's wanted.
- Messages take `{user}`, `{role}`, `{days}` and `{server}`, and may
  include `<id:customize>` (Channels & Roles, verified 2026-11-20 in
  Track E). `allowedMentions` is the member alone.
- Network errors and 5xx retry on the next poll; a refusal that won't
  change on its own pauses the rule, never retries every poll
  (AGENTS.md's scheduler rule).

### Chains and loops

A role the bot gives triggers "gains a role" like any other, and that's
wanted ("joins → give Guest", then "gains Guest → after 30 days → check
in"). The risk is a loop (rule 1 gives X, rule 2 takes X on gaining it,
or two rules swapping roles). Options:

- **Ignore the bot's own role changes** (MEE6's rule). Simple, but
  breaks the chain above, which is the owner's main case.
- **Allow chains, refuse loops when a rule is saved** (recommended):
  the page rejects a rule whose action would trigger, through the
  others, a rule that gives back what it takes. With one action and
  three triggers that's a small graph check over a server's rules
  (capped, below). As a backstop at run time, one member's immediate
  actions stop after a few steps in one go, logged.

### Turning a rule on

Turning on a "gains a role" rule doesn't queue it for everyone who
already holds the role (Track E's `enabled_at`): it seeds silent
progress rows for current holders, so only gains from then on count,
and "loses a role" works for them. The same pass, on startup, catches
gains made while the bot was offline (Track E's reconcile, here per
rule). This fetches every member of the server: fine at the sizes
expected (up to about 2000 members, the owner, 2026-12-05), one
request per 1000 members, done once per startup, not per poll.

### Who sets them up, and where

- **The dashboard**, on a new Automations page under
  `/servers/:guildId` in `/app` (decision 0019), `requires('admin')`
  (decision 0025), checked fresh on every change (decision 0012).
  Writes go through `src/automations/storage.ts` and tell the page's
  stream (decision 0020).
- A rule that gives or takes a role is refused unless the admin could
  manage that role themselves (above it in the hierarchy, or the owner),
  so the bot can't be used to hand out a role its user couldn't, in the
  spirit of `/recruit config`'s "a role the moderator could ping
  themselves".
- The page warns, and still saves, when the bot lacks a permission or
  sits below a role, and shows paused rules with the reason.
- **No slash command to build rules.** A `/automation list` that links
  to the page, and maybe `toggle`, is enough (Inputs). E2's planned
  `/rolecheck` is replaced by the check-in template on the page.

### Storage (a new area, `src/automations/`)

One migration, pre-release (decision 0003, additive anyway):

```sql
CREATE TABLE automations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,
    trigger TEXT NOT NULL,          -- 'join' | 'role_gained' | 'role_lost'
    trigger_role_id TEXT,           -- NULL for 'join'
    delay_minutes INTEGER NOT NULL DEFAULT 0,
    action TEXT NOT NULL,           -- 'post' | 'dm' | 'add_roles' | 'remove_roles'
    channel_id TEXT,                -- for 'post'
    message TEXT,                   -- for 'post' and 'dm'
    role_ids TEXT,                  -- JSON array, for the role actions
    enabled INTEGER NOT NULL DEFAULT 1,
    paused_reason TEXT,             -- set when a refusal paused it
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

-- One row per member a rule is following: "has gained the role" for
-- role rules (so a second update doesn't fire again), and the due time
-- for delayed actions.
CREATE TABLE automation_members (
    automation_id INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    due_at INTEGER,                 -- NULL: nothing pending
    done_at INTEGER,
    skipped_reason TEXT,            -- e.g. DMs closed
    PRIMARY KEY (automation_id, user_id)
);
```

Rows are deleted when the member leaves (`GuildMemberRemove`), and a
server's all go on `GuildDelete`; a role's rules pause when the role is
deleted (`roleDelete`, as the collections and settings areas do).
Limits in the storage module: 25 rules per server, message up to 2000
characters with placeholders filled in.

## Later candidates (not in this plan's PRs)

- **Button roles**: a panel message with buttons members click to take
  or drop roles. Interactions only, no new intent. Overlaps with
  Discord's own Channels & Roles onboarding, so only if the owner wants
  it beyond that.
- **Reaction roles**: the older form of the same; needs the
  `GuildMessageReactions` intent (not privileged).
- **Sticky roles**: give back a member's roles when they rejoin. Means
  keeping their roles after they leave, a privacy question of its own.
- **Repeat** a delayed action every N days while the role is held
  (Track E's E-later: "repeat the check-in while someone is still a
  Guest").
- **Buttons on the check-in** ("Still a guest", "Joined the FC"),
  Track E's E3.
- Several actions per rule; a "leaves the server" trigger posting in a
  mod channel; conditions beyond the trigger's role.

## Suggested pull request order

Each passes `scripts/check.sh` on its own; the first is the only one
with a deploy-time risk.

1. **R0, decision records** (docs only): the `GuildMembers` intent and
   `Partials.GuildMember` (Track E's planned record), and member
   automations replacing E2's `/rolecheck`, each with the Why as
   `TODO(Alex)`. Updates Track E to point here.
2. **R1, the intent**: `clientOptions.ts` requests `GuildMembers` with
   `Partials.GuildMember`; README's Local Setup and
   `ORACLE_CLOUD_DEPLOYMENT.md`'s privileged intents. Tried on the dev
   application first (the login, and logging a member update when an
   onboarding option is picked, to settle the unverified point above).
   **Only after the switch is confirmed on the production application.**
   Restarts the bot.
3. **R2, storage and engine**: the migration, `src/automations/storage.ts`,
   the member add, update and remove events, the due check in
   `ready.ts`'s list, the startup seeding pass, the "post a message"
   action only. Tested through `startScheduler` with fake timers and
   fake members. Nothing configures rules yet, so nothing changes for
   users.
4. **R3, the API**: `/api/servers/:guildId/automations` routes (list,
   create, edit, toggle, delete), admin, the loop check and the role
   check, in `ROUTE_ACCESS`'s tests.
5. **R4, the page**: the Automations page in `/app`, with the check-in
   template, warnings and paused rules. Publishes the site. This is where
   E2 is usable; README's Features and the roadmap's Done entry.
6. **R5, the join trigger and role actions**: "joins" (after screening),
   give and take roles, the Manage Roles warnings. Join roles are usable.
7. **R6, DMs**, and `/automation list` if wanted.

## Inputs needed from the owner

1. **Option C over A?** (A: `/rolecheck` as designed, join roles
   separately later; C: member automations, check-in as a template.)
2. **The switch on both applications?** The intent must be on for the
   production *and* the local-dev application before R1 merges, or the
   bot can't log in after the deploy.
3. **Chains**: allow a bot-given role to trigger another rule (with the
   loop check), or ignore the bot's own changes as MEE6 does?
4. **Waits in hours too**, or days only (the check-in needs days; a
   "remind me to pick a role after 1 hour" needs hours)?
5. **A slash command at all**, or the dashboard alone?
6. **DMs**: in scope (MEE6 leaves them out; members who don't accept
   them are simply skipped), or channel posts only?
