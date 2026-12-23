# Plan: an FFXIV page in `/app`, with Lodestone news and trial member follow-ups

The owner's asks (2026-12-11): a page in `/app` that houses a server's
FFXIV features; Lodestone news and scheduled events (Track C of
[`minecraft-ff14-features.md`](minecraft-ff14-features.md#track-c-lodestone-news-and-scheduled-events))
built on it, set up on the dashboard only; and the page taking over
`/recruit`'s settings.

This plan replaces Track C's **Commands**, **Layout** and **Steps**, and
changes where its settings live. Track C's data source, polling, schema,
posting and maintenance event rules still hold, except where this plan
says otherwise.

## The owner's calls (2026-12-11)

Second round, answering the plan's open questions:

- **Moderators and Lodestone:** a toggle, the admins', lets the server's
  moderators see the Lodestone section read-only. Without it they don't
  see it.
- **`/recruit config` goes after the section has been tried live**, in a
  PR of its own (F2), not with the section.
- **Every Lodestone category** C0 confirms is offered: topics, notices,
  maintenance, updates, status and the developers' blog (C0, 2026-12-12).
- **The page's name** is **FFXIV** (2026-12-12), in the navigation and
  its heading, from the suggestions FFXIV, Final Fantasy XIV, Eorzea,
  Free Company, and FC & Lodestone.
- **`/recruit` follows the moderator tier** (2026-12-12), on the page
  and in every subcommand: the admins and moderator roles, Manage Server
  only while the server's switch is on (decision 0030's Consequences).
  The command's check is a PR of its own before F1 (F0b below).

First round:

- **An FFXIV page** in `/app` holds the server's FFXIV features, each as
  a section of its own. A setting used by one feature stays with that
  feature (why the settings page moves were cancelled, #185 to #187); the
  FFXIV page is that feature's home.
- **Lodestone news is set up on the dashboard only.** There's no
  `/lodestone` command.
- **Lodestone its own feature, with an event for automations later**
  (path 3 of the three weighed with the owner; see Why not automations
  now). A new post is an event inside the bot. A `lodestone_posted`
  automation trigger comes later, when a server needs routing beyond
  "this category goes to that channel". The automations stay built
  around members until then (decision 0028).
- **The page takes over `/recruit`'s settings**: the follow-ups' channel,
  ping role and default days.
- **`/recruit` stays its own feature**, not an automation template:
  trial members may not be in the Discord server (Discord is optional,
  the owner's rule).

## Why not automations now

Weighed with the owner (2026-12-11). The automations are built around a
member:

- one run per member per automation (`automation_runs`, `UNIQUE
  (automation_id, user_id)`);
- the `check` step fetches that member afresh;
- role steps change their roles;
- `{user}` fills in their mention.

Lodestone has no member. It's a polled feed with its own storage and
de-duplication, and its maintenance events keep state across posts: a
follow-up post edits its event, and one a human deleted is never
recreated. Steps hold no such state.

The three paths:

1. **Lodestone its own feature**, set up on the page. No trigger.
2. **A mix**: Lodestone's own polling and storage, its posting done by
   automations. That needs:
   - runs about something other than a member (a change to the runs'
     storage);
   - the steps allowed per trigger, checked when an automation is saved;
   - posts with embeds and news placeholders;
   - a record superseding 0028's "Features with their own data and
     commands … stay their own".
3. **Path 1 now, emitting an event** that path 2's trigger can listen to
   later, without touching the poller. **The owner's choice.**

## The page

- **`/app/servers/<id>/ffxiv`**, in the server's navigation
  (`web/src/ServerNav.tsx`) as **FFXIV**, shown to those who may open one of its sections.
  `GET /api/servers/<id>` gains `pages.ffxiv`.
- **Who may open it: the moderators, admins included**, as `/recruit` is
  the moderators' (`settings/commandAccess.ts`). Each section checks its
  own right:
  - **Trial member follow-ups**: moderators, as `/recruit` is.
  - **Lodestone news**: admins change it, as it posts in channels and
    pings roles for the whole server. Moderators see it read-only when
    the section's toggle (below) allows it, and don't see it otherwise.
- **Each section loads on its own**, as the settings page's sections do
  (the notices channel's pattern), so one asking Discord for the
  viewer's permissions in each channel doesn't hold up the others.
- **Routes:**
  - `GET /api/servers/<id>/ffxiv/follow-ups` and `POST …/ffxiv/follow-ups`
    (`moderator` routes);
  - `GET /api/servers/<id>/ffxiv/lodestone` (a `moderator` route that
    answers 404 to a moderator while the toggle is off, and a read-only
    view while it's on) and the Lodestone section's writes (`admin`
    routes);
  - each listed in `ROUTE_ACCESS`, and each write asking Discord afresh
    (decision 0012).
- **A channel the viewer can't see** is never named to them, in either
  section or in the read-only view. It shows as "a channel you can't
  see", as for the notices channel and in #187's follow-ups section.

## Trial member follow-ups on the page

Closed #187 holds most of this, built for the settings page. Its branch,
`claude/feat-follow-ups-on-settings-page` (kept on GitHub), is stacked on
the cancelled #185 and #186, so **take only its follow-ups work, not the
branch**:

- **Take:**
  - `src/ffxiv/recruit/followUpSettings.ts` and its test;
  - `web/src/followUps.ts`, `web/src/FollowUpsSection.tsx` and their
    tests;
  - `mentionable` on `DashboardRole` (`dashboard/access.ts`) and in
    `test/dashboard/fakeGuilds.ts`;
  - the follow-ups' tests in `test/dashboard/settingsApi.test.ts` and
    the route matrix's entries in `test/dashboard/servers.test.ts`,
    moved to the FFXIV routes.

  Its commits for these: c8513b2, 54a5eda, 27a5b76 and 6cc961b.
- **Leave:**
  - usernames on the settings page (contrary to decision 0029);
  - the reminders' switch;
  - the cancelled decision 0030;
  - the settings page edits;
  - its README, roadmap and status text.
- **Rewrite:**
  - its comments citing "decision 0030": P0 took that number, so check
    each still says what [0030](../decisions/0030-an-ffxiv-page-with-lodestone-on-the-dashboard.md)
    decided;
  - its routes, re-placed after #184's route split and #188, under
    `/ffxiv/` with the `moderator` right (it had `admin`, for the
    settings page).

What the section does:

- **The command's rules:**
  - a role the viewer could ping themselves in the channel (anyone may
    mention it, or they have Mention Everyone there), never `@everyone`,
    checked only when the role or channel changes;
  - 1 to 365 days;
  - a text channel.
- **One rule the dashboard adds**, as for the notices channel: the
  channel must be one the viewer can send in. `config.ts` doesn't check
  that.
- **Saving resumes follow-ups** a refused post paused, as choosing the
  channel with the command does.
- **The section says** when the bot can't post there or reach the role,
  or the role was deleted.

### `/recruit config`'s removal (F2)

It goes once the section has been tried live (the owner's call), in F2,
a PR of its own after F1. Until then both set the same settings, and the
hints name both. Pre-release, a command's shape is cheapest to change
now. The rest of `/recruit` stays: `add`, `list`, `edit`, `resolve`,
`snooze`, `remove`.

- **The hints that name the command:**
  - `followUpsBlockedNotice` (`subcommands/helpers.ts`) has two cases:
    no channel set, and follow-ups paused by a refused post ("…then run
    `/recruit config channel:` to resume"). Both point to the page, where
    follow-ups are set up and resumed after F2. It's shown by `add` and
    `list`, by `edit` and `snooze` through `withBlockedNotice`, and by
    `config` itself until F2.
  - `add`'s `days` option description.
  - Comments: `ffxiv/recruit/storage.ts` (three),
    `ffxiv/recruit/followUps.ts`, and `src/core/database.ts` beside a
    merged migration. Editing a comment there is allowed; the SQL stays.
- **Linking the page from a command.** Only `authConfigFromEnv`
  (`dashboard/auth.ts`) reads `DASHBOARD_URL` today, once at startup for
  the dashboard. F1 adds a small helper that gives commands the same
  validated origin. Without a dashboard configured, a hint names "the
  dashboard's FFXIV page" without a link.
- **A bot without a dashboard** (local development, a self-host) can't
  set up or resume follow-ups after F2. That's the cost of the
  dashboard-only direction, for 0030's Consequences and the owner to
  accept.
- **Tests F2 changes:**
  - the expected strings in `test/ffxiv/commands/recruit.test.ts`;
  - test names in `test/ffxiv/recruit/storage.test.ts` and
    `followUps.test.ts`;
  - `config`'s tests, deleted with it;
  - the command snapshot.

  The PR says so (AGENTS.md, Tests).

### Trial members on the page (F3)

The owner's ask (2026-12-22): the section lists the trial members added
with `/recruit`, and the page does what `/recruit`'s subcommands do, so a
moderator can work from either. The commands stay; the page is a second
way in, for the same people (the moderator tier, decision 0030), so
nobody may do more than they already can and decision 0034's threat
model covers it: each write asks Discord afresh, as the follow-ups'
settings do.

- **Its own section, "Trial members", below the follow-ups' settings**:
  the settings ask Discord for the moderator's channels on load, the list
  doesn't, and the two save and refresh separately.
- **Kept live** (decision 0020): entries change from Discord as often as
  from the page (`/recruit`, another moderator, a follow-up posted), so
  every write in `ffxiv/recruit/storage.ts` tells `recruitsTopic` after it
  changes something. The stream's recheck uses the 30 s answer, as a
  collection's does: nothing in the list depends on the viewer.
- **Who added an entry** is named through `core/memberNames.ts`, as
  collections name members, so the names survive a restart's empty cache
  within its request budget.
- **The page's actions name an entry by its ID**, not its name as the
  command does: a rename can't send a later action to the wrong entry.
  Each route checks the entry is open and in the server of the URL.
- **The rules are the command's**, moved where both use them: the open
  cap, a name already open, `edit`'s days counted from when they were
  added and `snooze`'s from now, a new date posting the follow-up again.

PR order, each a behaviour a moderator can use once it deploys:

1. **F3a, the list**, live. Done.
2. **F3b, adding one** from the page (name, note, days), with the
   command's refusals. Done.
3. **F3c, a row's actions**: edit (name, note, days after added), snooze
   (days from now), resolve (promoted or left) and remove, with a
   confirmation for remove. Done, at about 690 changed lines of
   production code, past decision 0037's 600: the four actions share
   one panel, one route helper and one focus flow, so splitting edit
   and snooze from resolve and remove would land most of that code in
   the first PR anyway, for about 60 lines less each and two deploy
   approvals instead of one.

## Lodestone news on the page

Track C's design, set up on the page instead of by commands. **Wherever
Track C says `/lodestone` (its Layout, Polling, Schema note, Events and
Steps), read this section, and follow this plan's PR order rather than
Track C's Steps.** Its settings, by Track C's schema:

| Section part | Replaces | Behaviour |
|---|---|---|
| **Categories** | `/lodestone subscribe` / `unsubscribe` | Every category C0 confirms (topics, notices, maintenance, updates, status, developers; the owner's call) is offered, each off, or on with a channel and an optional role to ping. The channel is one the admin can send in (`core/postChannels.ts`, as the notices channel), and the role one they could ping, by `/recruit`'s rule. The section shows what the bot lacks in the channel: View Channel, Send Messages, and Embed Links (which `botCanPostIn` doesn't check, and the posts are embeds). |
| **Paused categories** | Track C's "removes or disables that subscription and shows it in `/lodestone list`" | A category whose channel was deleted, or where Discord refused a post for good, is paused (`news_subscriptions.enabled = 0`), not deleted, and the section says why. Saving it with a channel resumes it, as for the follow-ups. |
| **Region** | `/lodestone region` | The Lodestone locale (`na`, `eu`, …, as C0 confirms). |
| **Maintenance events** | `/lodestone events` | Off by default. On, the admin ticks which kinds of maintenance get an event (All Worlds and emergencies, their data center, the Lodestone, the companion app, the Mog Station, …; the owner, 2026-12-12, in place of Track C's `all_worlds`, `game` and `everything`), All Worlds and emergencies ticked to start. Every maintenance post is sent whichever are ticked. It warns when the bot lacks Create Events. |
| **Other announcements** | `/lodestone announcements` | `off`, `manual` or `auto` (C4 and C5). |
| **Send a test post** | `/lodestone latest` | Posts the newest item of a category in its channel, to check the setup. It **pings no one** (no role mention, `allowedMentions` empty), isn't recorded in `news_deliveries`, and is limited to one per category a minute per server. |
| **What's happened** | `/lodestone list`'s counts | How many automatic events were later corrected or deleted (C5's evidence for `auto`). |
| **Moderators can see this section** | (none) | A toggle, the admins', off by default: on, the server's moderators see the section read-only (the settings, not the controls). |

**Schema changes to Track C's block** (C2's migration, noted there too):

- `news_subscriptions.enabled INTEGER NOT NULL DEFAULT 1`, for paused
  categories;
- `news_guild_settings.moderators_see INTEGER NOT NULL DEFAULT 0`, for
  the moderators' toggle.

Still in Discord, for members:

- the posts themselves (embeds, the role ping above the embed);
- C4's **Create event** button and form, and C5's **Fix times** and
  **Remove event** buttons, which check the clicker's permissions in
  code.

These are actions on a post where it is, not settings.

### The event for automations later

- **Posting isn't a listener.** The poller, a scheduled check, posts and
  records deliveries itself, awaited and with the check's `AbortSignal`.
  That way `stopScheduler` waits for sends under way, and nothing touches
  the database after it closes (AGENTS.md; Track C's Polling).
- **A thin hook after a delivery is recorded:** an in-process notifier
  (`src/ffxiv/lodestone/newsEvents.ts`, synchronous like
  `core/liveUpdates.ts`), with no listener yet.
- **Later, the trigger:** a `lodestone_posted` trigger listens there and
  only starts automation runs, which the runner sends in its own check.
  It needs no change to the poller, and it comes with its own record.

## Decision records

- **P0, a record for the page and Lodestone** (proposed, the Why the
  owner's), in F0: [0030](../decisions/0030-an-ffxiv-page-with-lodestone-on-the-dashboard.md).
  It says:
  - an FFXIV page in `/app` for a server's FFXIV features, each a
    section with its own right;
  - Lodestone set up on the dashboard only;
  - `/recruit config` replaced by the page's section after a live try,
    and a bot without a dashboard unable to set up follow-ups then;
  - Lodestone its own feature, emitting an event for automations later.

  It agrees with 0028, which already says features like Lodestone stay
  their own and "may later emit a trigger", and supersedes nothing.
- **Track C's planned record** (fetching from an outside service, and
  creating Discord scheduled events: both firsts) stays, in C2's PR as
  planned.

## Suggested pull request order

Each passes `scripts/check.sh` on its own, updates the README, roadmap
and `docs/status.md`, and has a Deploys line.

1. **F0, docs:** the P0 record (0030). Track C's Commands, Layout and Steps
   already point to this plan. Deploys: Markdown only.
2. **F0b, `/recruit` checks the moderator tier:** every subcommand
   checks `tiersOf` in code, as `/collectionadmin` does, refusing
   ephemerally otherwise. Deploys: restarts the bot; no command data
   changes.
3. **F1, the page and follow-ups:**
   - the FFXIV page shell (route, navigation, `pages.ffxiv`);
   - the follow-ups section, from #187's files (above), under `/ffxiv/`
     with the `moderator` right;
   - the commands' link helper;
   - `/recruit config` kept, the hints naming the page too.

   Deploys: restarts the bot, publishes the site, and re-registers
   `/recruit`, as `add`'s `days` description changes (and the command
   snapshot with it).

   **Split (2026-12-12)** into three PRs, each small enough to proofread:
   F1a, the bot's follow-ups routes and `pages.ffxiv` (restarts the bot;
   a site built before it ignores the new key); F1b, the page and its
   section in `/app` (publishes the site); F1c, the commands' link
   helper and hints (restarts the bot, re-registers `/recruit`). Then
   (the owner, 2026-12-12) F1c became `/servers` listing moderators'
   servers and linking every page, FFXIV and Automations among them
   (restarts the bot), and the hints moved to F1d.
4. **F2, `/recruit config` removed**, once the owner has tried F1's
   section live: the subcommand, and the hints, comments and tests above.
   Deploys: restarts the bot and re-registers `/recruit`.
5. **C0, verify (docs and fixtures):**
   - the other categories and locales;
   - where a post body comes from;
   - the Atom fallback;
   - the news API's terms and rate limits.

   Real responses saved as fixtures. Deploys: no runtime change.
   **Done 2026-12-12**: Track C's Data source has the findings, and
   "The owner's calls on C0" below what was decided from them.
6. **C1, the source client** with a stubbed `fetch` and the fixtures
   (brief below). Deploys: restarts the bot; nothing calls it yet.
   **Done 2026-12-12.**
7. **C2, storage, poller and posts:**
   - the migration, with the two columns above;
   - the poller as a scheduled check (once per locale, never per server,
     no backlog flood, deliveries recorded, posting awaited);
   - the embed builder;
   - the notifier hook (`newsEvents.ts`).

   Includes Track C's record. Deploys: restarts the bot; no server
   subscribes until C2b.
   **Done 2026-12-12**, with decision 0031 proposed. What it changed
   from Track C's schema, all for C2's own rules: `news_subscriptions`
   has `since` (posts that appeared after it, reset on resume) in place
   of `created_at`, and `paused_reason`; `news_items` has `seen_after`
   (the locale's previous read, NULL for posts recorded without posting)
   and a new `news_locales` says when each locale was last read, so a
   gap of more than a day records rather than posts; `news_deliveries`
   has `locale` and `delivered_at` (for pruning); `news_events` and the
   settings' `events_mode`, `data_center` and `announcement_events` are
   left to C3 and C4, which add them with the code that reads them.
   `setNewsLocale` restarts a server's subscriptions when the locale
   changes. For C2b: tell `core/liveUpdates.ts` a topic when the poller
   pauses one, and check before each send that the subscription still
   posts to that channel, as the poller reads what's owed once per
   locale and an admin's change mid-batch would otherwise post to the
   old channel once.
8. **C2b, the Lodestone section:** categories (paused ones included),
   region, the test post and the moderators' toggle on the FFXIV page,
   with its routes. Deploys: restarts the bot and publishes the site.
   **Split (2026-12-13)** like F1, each small enough to proofread: C2b1,
   the bot's routes, the live-updates topic and the poller re-reading
   each post before sending it (C2's two to-dos), with decision 0031
   marked Accepted (restarts the bot); C2b2, the section in `/app`
   (publishes the site). What C2b1 settled: the test post sends from
   the poller's last read, kept in memory, so it never asks Lodestone
   News (0031's bound), and answers "no news yet" until the first read
   after a restart; a pause is stored as a reason the section can name
   (`channel-gone`, `missing-access`, `missing-permissions`) rather than
   the log's text.
   **Done 2026-12-13**: C2b1 (#202), and C2b2, the section in `/app`.
   A category on in a channel the admin can't choose from (hidden or
   deleted) is kept until they choose another or Off; a moderator the
   bot answers 404 sees no section at all.
9. **C3, maintenance events:**
   - the classifier;
   - the create, edit, skip and dismiss rules;
   - the section's events setting;
   - Create Events in the README's invite permissions.

   Deploys: both.
   **Split (2026-12-13)** like C2b: C3a, the bot's side (migration 15,
   `maintenance.ts`, `maintenanceEvents.ts`, the events route; restarts
   the bot), and C3b, the setting in `/app` (publishes the site). What
   C3a settled:
   - events are made from maintenance posts a server is sent, so they
     need the Maintenance category on, and are made after the post;
   - the kinds: All Worlds and emergencies (ticked to start), the
     server's own data center (chosen from the 11 physical ones, checked
     2026-12-13), the Lodestone, the companion app, the Mog Station with
     the Online Store, and other; a service's emergency is the service's,
     and a data center's emergency is that data center's (so servers
     elsewhere don't get it under All Worlds); a title naming several
     data centers counts for each;
   - a follow-up saying a maintenance under way already ended ends its
     event a minute from now, rather than leave it running;
   - **deferred:** Track C's "a known post's times change, edit the
     event". The Lodestone posts a follow-up (a new post) for a change,
     which C3a handles; an edited post's new times aren't read again, as
     a post is handled once, when it's sent. Revisit if one is seen;
   - a follow-up's stem drops only the suffix after its dates' bracket,
     so a colon earlier in a title stays in both;
   - `news_events` has no `origin` or `corrected` yet: C5 adds them with
     the code that reads them;
   **Done 2026-12-13**: C3a (#204), and C3b, the setting on the page
   (on, the kinds, the data center; the section says when the region
   has no times, the bot lacks Create Events, or Maintenance is off).
   - **not verified live** (try on the dev server now C3b is in): whether
     Discord refuses a past start (the rule starts a maintenance under way
     a minute ahead either way), whether it lets an active event's end be
     moved, and what editing an event it already completed answers (10070
     marks it dismissed; anything else is logged).
10. **C4 and C5 as Track C has them:** the manual and auto announcement
   modes, with the buttons in Discord and the modes on the page.
   Deploys: both.
   **C4 split (2026-12-13)** like C3: C4a, the bot's side (migration 16,
   the patterns, the button and form, the route; restarts the bot), and
   C4b, the switch on the page (publishes the site). What C4a settled:
   - the button's on by default (Track C's `manual`), so posts after the
     deploy carry it in `na` and `eu`, before the page can turn it off;
   - who may press it: members with Create Events, as Discord asks of
     anyone making an event (Administrators have it);
   - the times are typed `YYYY-MM-DD HH:MM` in a time zone the form
     starts with the post's own (NA's Pacific, EU's UK time, and so on),
     as Discord's forms have no date picker; a blank end is an hour, as
     the event says; a start passed or over a year away is refused;
   - the post a press is about is found by its message, now recorded with
     each delivery, so the button's ID stays fixed;
   - a post gets one event from its button: the button is taken off, and
     a second press or form finds the first event and links it;
   - English titles only; other regions' posts get no button, and the
     section says so.

   **C4 done 2026-12-13**: C4a (#206), and C4b, the switch on the page
   (on or off; the section says when the region's titles aren't read or
   neither Topics nor Notices is on).

   **C5 split (2026-12-13)** in three, each small enough to proofread:
   C5a, reading an announcement's times from its post (the Atom feed's
   reader and the times' reader, nothing calling them; restarts the
   bot), C5b, `auto` mode's bot side (restarts the bot), and C5c, its
   switch on the page (publishes the site). Decision 0032 (accepted 2026-12-14) in
   C5a, for the second outside host and the reading rules. What C5a
   settled, from the NA and EU topics saved (a new EU fixture,
   2026-12-13):
   - bodies come from `<content>` (the whole post; `<summary>` is cut
     short), read with regular expressions, not a new dependency: the
     feed is generated and flat, and an entry it can't read leaves its
     post the button;
   - many dated topics give no time in the post at all (the Starlight
     Celebration links its special site), so they keep the button;
   - the reader answers only for one time, or one "X to Y" range, each
     with a date and year, a time and a zone it knows (fixed offsets as
     labelled: PST is PST, even in summer); a second zone's time must
     be the same moment, a weekday the date's, and any other date with
     a year a time's own day; a time said to be an end or deadline
     ("until …", or under an "End Date" heading) is never a start on
     its own; a zone with an offset ("UTC+9") counts as none; an edit
     note ("* Updated …") is left out, unless it says more than its date;
     a time written before its date, or with a month abbreviated as
     notices write them ("Dec. 8, 2026 8:00 p.m."), makes it unsure, so
     notices keep the button for now;
   - an event is made only for a start to come within 120 days (Track
     C's horizon; the button's form allows a year), an hour long when
     the post gives no end;
   - it reads 5 of the 20 topics saved, the same moments in NA and EU.

   **C5b brief**, the plan unless the owner says otherwise:
   - the bodies are asked for only when a server in `auto` (na or eu)
     is owed a post `isDatedAnnouncement` accepts, once per feed per
     read, so at most two requests per locale every 10 minutes and
     usually none;
   - the post is sent with its Create event button as now; then, if the
     times are read and `autoEventWindow` makes an event, the bot makes
     it (the description says it was read from the post, automatically,
     with the link) and swaps the button for **Fix times** and **Remove
     event**; if anything fails, the button stays;
   - migration 17: `news_events.corrected`, and `origin = 'auto'`;
   - Fix times opens the button's form with the event's times and edits
     the event (`corrected = 1`); Remove event asks to confirm, deletes
     the event (`dismissed = 1`) and puts the Create event button back;
     both check Create Events, as the button does;
   - the announcements route accepts `auto`, and the section's body
     carries the counts: events made automatically, corrected, removed
     (by the button or deleted in Discord), Track C's evidence for
     staying on `auto`.

   **C5b done 2026-12-14** (migration 17), as the brief had it. What it
   settled:
   - the post carries the event's link beside Fix times and Remove
     event; Remove event asks the presser first (an ephemeral question
     with its own button), as it deletes the event for everyone;
   - **Manage Events, not Create Events**, for Fix times and Remove
     event (from review, checked against Discord's docs 2026-12-14):
     Create Events lets a member change only events they made, and the
     bot's is someone else's, so the brief's "as the button does" would
     have let them do what Discord wouldn't;
   - Fix times opens the button's form without its name (it changes
     only what the bot read) and with the event's times in the post's
     zone, at once, as a form must be Discord's first answer within
     3 s; its submit checks the event is still there. The description
     then says a member corrected it. A start that has passed is
     refused there as for the button, so an event under way can't be
     fixed, only removed; Remove event defers before asking Discord;
   - the bot's event and a member's form reserve the post's event in
     turn (`claimPostEvent`), and the bot makes none for a post that
     has one, so a press while the feed is read never ends in two;
   - an event deleted in Discord is counted removed when Fix times or
     Remove event finds it gone (and the post gets its Create event
     button back), not when it's deleted: the bot has no Guild
     Scheduled Events intent, so it isn't told. **Added after C5b**
     (the owner, 2026-12-14; decision 0033): the intent, not privileged,
     and `ffxiv/events/guildScheduledEventDelete.ts` mark an event the
     bot made dismissed as it's deleted before its end, maintenance ones
     too, and its post's leftover buttons put the Create event button
     back, unless a member has since made it another event;
   - a Create event button left on a post (the swap failed) links the
     bot's event rather than make a second;
   - the section's data carries `announcements.autoEvents` (made,
     corrected, removed), over the events still kept: those that ended
     within the last 90 days, as `pruneNews` drops older ones; the page
     shows `auto` as off until C5c.
   - **not verified live:** the event's link button, editing an event's
     times, and deleting one.

   **C5c done 2026-12-14**: the section's Events from announcements part
   offers Off, the Create event button and Automatic as three choices
   (one Save), the problems it names applying to both the button and
   Automatic, and shows Automatic's recent counts (events to come, or
   ended in the last 90 days) once
   there are any, or while Automatic is chosen; moderators the admins
   allow see the mode and the counts. A mode from a later bot reads as
   Off, and a bot without counts shows none.

## The owner's calls on C0 (2026-12-12)

C0's findings are in Track C's Data source. The owner took each
recommendation:

- **Automatic maintenance events (C3) for `na` and `eu` only.** Their
  times held up (20 of 20, follow-ups matching by title once spaces are
  collapsed). `de` (a window ending before it starts, 4 of 7 follow-ups
  not matching by title) and `fr` and `jp` (no times) get their
  maintenance posts but no events, and the section says events aren't
  offered in those languages. C3 still checks that an end is after its
  start and counts windows that touch as overlapping. Reading times
  from bodies per language is left out.
- **A post the API misses is accepted** for now (one notice of 20 in
  the feed). The Atom feed may become a second source for news
  categories later if misses prove common.
- **Attribution:** each post's embed footer says "via Lodestone News",
  and the README credits it, as the API's terms ask (non-commercial
  use, attribution appreciated).
- **Polling:** one `/news/all` request per locale in use every 10
  minutes, a few minutes after the service's refresh at :05, :15, and
  so on, replacing Track C's "5 to 10 minutes".

## C1 brief: the source client

For the session that builds C1 (the owner, 2026-12-12: a new session
once C0 has merged). It replaces Track C's `fetchItems(category,
locale)` with one request per locale, as C0 found `/news/all`.

**Files** (Track C's Layout, without the command):

- `src/ffxiv/lodestone/source.ts`: the types and the interface the
  poller will use, so another source (the Atom feed, C2 or later) can be
  added without touching it:
  - `LOCALES = ['na', 'eu', 'fr', 'de', 'jp']`, `type Locale`, and
    `isLocale(value)`: the bot checks the locale itself, as the API
    answers NA's items for an unknown one;
  - `CATEGORIES = ['topics', 'notices', 'maintenance', 'updates',
    'status', 'developers']` and `type Category`;
  - `NewsItem`: `id` (text of any length: the developers' blog's are tag
    URIs), `url`, `title`, `publishedAt` (ms since the epoch, from
    `time`), and optionally `description`, `imageUrl`, and `window`
    (`{ start, end }` in ms, maintenance only);
  - `interface NewsSource { latest(locale, signal): Promise<Record<Category, NewsItem[]>> }`.
- `src/ffxiv/lodestone/lodestoneNews.ts`: the client for
  `https://lodestonenews.com/news/all?locale=<locale>`:
  - `AbortSignal.any([signal, timeout])` with a timer the tests' fake
    timers can advance (`core/offsiteBackup.ts` does this, as
    `AbortSignal.timeout` can't be advanced), 10 s;
  - a generic `User-Agent` naming the bot, never the owner (no personal
    details to outside services);
  - a non-2xx answer, a body that isn't JSON, or one that isn't an
    object of arrays throws one error type the poller can log, saying
    which locale and why;
  - each item normalised on its own: one missing `id`, `url`, `title`
    or a parseable `time` is left out (logged once per fetch, with a
    count), the rest kept, so one bad item doesn't cost the batch;
  - `window` only when both `start` and `end` parse; otherwise none (`fr`
    and `jp` have none). A window ending before it starts is kept as
    given: C3's rules check that (the owner's calls on C0), and a test
    pins that C1 doesn't hide it;
  - only `https` URLs, as they go into embeds: an item whose `url`
    isn't one is left out; an `image` that isn't one is dropped, the
    item kept;
  - a category missing from the answer is an empty list, not an error.

**Not in C1:** polling, storage, posting, the Atom feed (bodies are
C5's, and reading XML without a new dependency is a choice for then;
adding one is the owner's call, AGENTS.md), the decision record (C2's).

**Tests** (`test/ffxiv/lodestone/lodestoneNews.test.ts`, `source.test.ts`),
with `fetch` stubbed by `vi.fn()` answering the fixtures in
`test/ffxiv/lodestone/fixtures/`:

- `na` normalised: six categories of 20, maintenance windows in ms, a
  topic's image and description, a developers' blog post's tag-URI ID;
- `jp`: the same shape, maintenance with no window;
- the request: the URL per locale, the `User-Agent`, the signal;
- refusals: an unknown locale never fetched; 404/500, HTML, `{}` or an
  array answer each a thrown error naming the locale; a timeout and an
  aborted signal;
- one malformed item left out and the rest kept; an item with a
  non-`https` `url` left out, a non-`https` `image` dropped; the `de`
  window that ends before it starts kept as given.

**Docs:** the README's Project Structure (and Testing if it lists
areas), the roadmap's Done entry, `docs/status.md`. Deploys: restarts
the bot; no command or site change.
