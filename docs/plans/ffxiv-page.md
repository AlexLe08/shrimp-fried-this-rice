# Plan: an FFXIV page in `/app`, with Lodestone news and trial member follow-ups

The owner's asks (2026-12-11): a page in `/app` that houses a server's
FFXIV features; Lodestone news and scheduled events (Track C of
[`minecraft-ff14-features.md`](minecraft-ff14-features.md#track-c-lodestone-news-and-scheduled-events))
built on it, set up on the dashboard only; and the page taking over
`/recruit`'s settings.

This plan replaces Track C's **Commands** section and changes where its
settings live. Track C's data source, polling, schema, posting and
maintenance event rules still hold, except where this plan says
otherwise.

## The owner's calls (2026-12-11)

Second round, answering the plan's open questions:

- **Moderators and Lodestone:** a toggle, the admins', lets the server's
  moderators see the Lodestone section read-only. Without it they don't
  see it.
- **`/recruit config` goes after the section has been tried live**, in a
  PR of its own (F2), not with the section.
- **Every Lodestone category** C0 confirms is offered.
- **The page's name** is the owner's pick from suggestions (open question
  below).

First round:

- **An FFXIV page** in `/app` holds the server's FFXIV features, each as
  a section of its own. A setting used by one feature stays with that
  feature (why the settings page moves were cancelled, #185 to #187); the
  FFXIV page is that feature's home.
- **Lodestone news is set up on the dashboard only.** There's no
  `/lodestone` command.
- **Path 3 for automations.** Lodestone is its own feature, built so a
  new post is an event inside the bot. A `lodestone_posted` automation
  trigger comes later, when a server needs routing beyond "this category
  goes to that channel". The automations stay built around members until
  then (decision 0028).
- **The page takes over `/recruit`'s settings**: the follow-ups' channel,
  ping role and default days.
- **`/recruit` stays its own feature**, not an automation template:
  trial members may not be in the Discord server (Discord is optional,
  the owner's rule).

## Why not automations now

Weighed with the owner (2026-12-11). The automations are built around a
member:

- each run belongs to one member (`automation_runs.user_id`, unique per
  automation);
- the `check` step fetches that member;
- role steps change their roles;
- `{user}` fills in their mention.

Lodestone has no member. It's a polled feed with its own storage and
de-duplication, and its maintenance events keep state across posts: a
follow-up post edits its event, and one a human deleted is never
recreated. Steps hold no such state. Routing Lodestone through
automations would need:

- runs about something other than a member, which changes the runs'
  storage;
- the steps allowed per trigger, checked when an automation is saved;
- posts with embeds and news placeholders;
- a record superseding 0028's "features with their own data stay their
  own" for Lodestone.

That is worth doing only once a server needs it.

## The page

- **`/app/servers/<id>/ffxiv`**, "FFXIV" in the server's navigation
  (`web/src/ServerNav.tsx`), shown to those who may open one of its
  sections. `GET /api/servers/<id>` gains `pages.ffxiv`.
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

## Trial member follow-ups on the page

The work closed in #187 (branch `claude/feat-follow-ups-on-settings-page`,
kept on GitHub) is most of this, moved from the settings page to the FFXIV
page:

- **`src/ffxiv/recruit/followUpSettings.ts`:** reading the body, what a
  save refuses, and the section's data, by `/recruit config`'s rules:
  - a text channel the viewer can send in;
  - a role they could ping themselves there (anyone may mention it, or
    they have Mention Everyone), checked only when the role or channel
    changes;
  - never `@everyone`;
  - 1 to 365 days.

  Saving resumes follow-ups a refused post paused.
- **`web/src/followUps.ts` and `FollowUpsSection.tsx`:** the client and
  the section. The section says when the bot can't post there or reach
  the role, or the role was deleted.
- **What changes from #187:** the routes move under `/ffxiv/`, and the
  right is `moderator`, not `admin`, as the command's is.
- **`/recruit config` goes once the section has been tried live** (the
  owner's call), in F2, a PR of its own after F1. Until then both set
  the same settings, and the command's hints name both. Pre-release, a
  command's shape is cheapest to change now.
  - **The rest of `/recruit` stays:** `add`, `list`, `edit`, `resolve`,
    `snooze`, `remove`.
  - **Its hints change:** `followUpsBlockedNotice` (shown by `add` and
    `list` when no channel is set) and `add`'s `days` option description
    name `/recruit config` today. They point to the FFXIV page instead,
    with a link where the dashboard's address is known (`DASHBOARD_URL`,
    `dashboard/auth.ts`). The comments in `storage.ts` and `followUps.ts`
    that name the command change with them.
  - **Registration:** removing a subcommand changes `/recruit`'s
    registered definition, so the deploy re-registers it and the command
    snapshot test changes.

## Lodestone news on the page

Track C's design, set up on the page instead of by commands. Its
settings, by Track C's schema (`news_subscriptions`,
`news_guild_settings`):

| Section part | Replaces | Behaviour |
|---|---|---|
| **Categories** | `/lodestone subscribe` / `unsubscribe` | Every category C0 confirms (topics, notices, maintenance, updates, status, developers; the owner's call) is offered, each off, or on with a channel and an optional role to ping. The channel is one the admin can send in (`core/postChannels.ts`, as the notices channel), and the role one they could ping, by `/recruit`'s rule. |
| **Region** | `/lodestone region` | The Lodestone locale (`na`, `eu`, …, as C0 confirms). |
| **Maintenance events** | `/lodestone events` | Off, `all_worlds` (the recommended default once on), `game` or `everything`, and the server's data center if set. It warns when the bot lacks Create Events. |
| **Other announcements** | `/lodestone announcements` | `off`, `manual` or `auto` (C4 and C5). |
| **Send a test post** | `/lodestone latest` | Posts the newest item of a category in its channel now, to check the setup. |
| **What's happened** | `/lodestone list`'s counts | How many automatic events were later corrected or deleted (C5's evidence for `auto`). |
| **Moderators can see this section** | (none) | A toggle, the admins', off by default: on, the server's moderators see the section read-only (the settings, not the controls). A column of `news_guild_settings` (`moderators_see INTEGER NOT NULL DEFAULT 0`), in C2's migration. |

- **Still in Discord, for members:**
  - the posts themselves (embeds, the role ping above the embed);
  - C4's **Create event** button and form, and C5's **Fix times** and
    **Remove event** buttons, which check the clicker's permissions in
    code.

  These are actions on a post where it is, not settings.
- **The event for automations later:**
  - **Now:** the poller tells new items to an in-process notifier
    (`src/ffxiv/lodestone/newsEvents.ts`, like `core/liveUpdates.ts`).
    The posting code is its first listener.
  - **Later:** a `lodestone_posted` trigger is a second listener, with
    its own record, and needs no change to the poller.

## Decision records

- **P0, a record for the page and Lodestone** (proposed, the Why the
  owner's), in the plan's first PR:
  - an FFXIV page in `/app` for a server's FFXIV features, each a
    section with its own right;
  - Lodestone set up on the dashboard only;
  - `/recruit config` replaced by the page's section;
  - Lodestone its own feature, emitting an event for automations later.

  It supersedes 0028 in part only if the owner wants the "later trigger"
  written as a commitment, and otherwise leaves 0028 as it is.
- **Track C's planned record** (fetching from an outside service, and
  creating Discord scheduled events: both firsts) stays, in C2's PR as
  planned.

## Suggested pull request order

Each passes `scripts/check.sh` on its own and updates the README, roadmap
and `docs/status.md`.

1. **F0, docs:** the P0 record, and Track C's Commands section marked as
   replaced by this plan.
2. **F1, the page and follow-ups:**
   - the FFXIV page shell (route, navigation, `pages.ffxiv`);
   - the follow-ups section, from #187 with its routes under `/ffxiv/`
     and the `moderator` right;
   - `/recruit config` kept; its hints name the page too.

   Restarts the bot and publishes the site.
3. **F2, `/recruit config` removed**, once the owner has tried F1's
   section live: the subcommand, its tests and snapshot, and the hints
   pointing to the page only. Restarts the bot and re-registers
   `/recruit`.
4. **C0, verify (docs and fixtures):**
   - the other categories and locales;
   - where a post body comes from;
   - the Atom fallback;
   - the news API's terms and rate limits.

   Real responses saved as fixtures.
5. **C1, the source client** with a stubbed `fetch` and the fixtures.
6. **C2, storage, poller and posts:**
   - the migration;
   - the poller as a scheduled check (once per locale, never per server,
     no backlog flood, deliveries recorded);
   - the embed builder;
   - the notifier (`newsEvents.ts`).

   Includes Track C's record.
7. **C2b, the Lodestone section:** categories, region, the test post and the moderators' toggle
   on the FFXIV page, with its routes.
8. **C3, maintenance events:**
   - the classifier;
   - the create, edit, skip and dismiss rules;
   - the section's events setting;
   - Create Events in the README's invite permissions.
9. **C4 and C5 as Track C has them:** the manual and auto announcement
   modes, with the buttons in Discord and the modes on the page.

## Open question for the owner

**The page's name** in the navigation and its heading. Suggestions:

- **FFXIV**: short, and how the community writes it.
- **Final Fantasy XIV**: spelt out, for members who don't play.
- **Eorzea**: the game's world, a little more flavour.
- **Free Company**: about the group rather than the game, if the page
  grows FC tools beyond Lodestone.
- **FC & Lodestone**: says what's there, at the cost of a longer label.

The route stays `/app/servers/<id>/ffxiv` whatever the label.
