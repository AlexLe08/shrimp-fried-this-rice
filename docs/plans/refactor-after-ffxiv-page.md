# Plan: refactor after the FFXIV page and the move to `/app`

The owner's ask (2026-12-23): a refactoring session covering the code
added since the last refactor (#179 to #184, "Refactor after
automations", 2026-12-11), done the way earlier sessions were, plus what
a senior engineer would check that they didn't.

Since then about 60 PRs merged, from #188 to #260: Lodestone (C0 to C5)
and the FFXIV page with its trial members (F0 to F2), the dashboard's
remaining pages moved to `/app` with a style system (P0 to P10), and
the Guild Scheduled Events intent. That is about 11,900 lines added and
3,100 removed in `src/` and `web/src/` (`git diff --shortstat 1f302a3
c701899 -- src web/src`).

## How the earlier sessions went, and what this one adds

- **Refactor before the feature tracks** (#30 to #38,
  [`refactor.md`](refactor.md)): a plan first, then one PR per task, no
  behaviour change, a command snapshot to prove it.
- **After the Minecraft features** (#114), **after B8** (#165, #167),
  **after automations** (#179 to #184): shared helpers moved into
  `core/` and `dashboard/`, big route files split "word for word", one
  stacked PR each, no plan file.

All of them looked for **duplicated code and big files**. This review
did that too. It also checked what they never looked at:

- **Data lifecycle.** What happens to a server's rows when the bot
  leaves it, and which tables only grow.
- **Indexes** for the queries the scheduler runs every minute.
- **Validation at trust boundaries**, the `/app` side included: data
  from a live stream reaches a page unchecked.
- **Failure isolation.** `/app` has no error boundary, so one bad
  answer blanks the whole site.
- **Whether the code still matches its decision records** (rate-limit
  budgets, decision 0039).
- **Log context**, coverage gaps, dead exports, and dependency
  advisories.

It was done by four read-only reviews (the bot's FFXIV code, the
dashboard's routes, `web/src`, and those cross-cutting checks). Their
claims that would change behaviour were checked against the code before
they went in here. One was dropped: "a member in timeout can still save
settings" is wrong, since `tiersOf` gives a member in timeout no tier.

## How to work through it

- AGENTS.md's workflow applies to every task: a worktree per PR,
  `scripts/check.sh`, `scripts/pr-size.sh`, the `reviewer` agent, a
  Deploys line, and squash-merged PRs titled like a commit subject.
- **Fixes first, then refactors.** Part 1 changes behaviour on purpose.
  Each is a small `fix:` PR with a test that fails before it. Part 2
  changes no behaviour. The command snapshot and the existing tests
  prove it. A test whose expected values would have to change means a
  refactor changed behaviour: stop and report it.
- **Moves are word for word.** A split moves code in one commit and
  makes edits in another, so the diff shows the move. Moved lines count
  towards decision 0037's 600, so each split is its own PR.
- Mark each task done here (strike it through, with its PR number) in
  its own PR. The last refactor PR adds the roadmap's Done entry for the
  series and removes this plan's Next up item. Part 1's fixes each add
  their own Done entry, since users see them.
- If a task turns out wrong, or a simpler shape fits better, say so and
  update this file in the same PR.

## The owner's calls (2026-12-23)

The owner took the recommendation on all four questions below. Each
question is kept with its reasoning, so a later session can see why.

1. **Delete reminders, `/recruit` and Lodestone data when the bot
   leaves a server?** Settings, collections, automations and Minecraft
   already do (`*/events/guildDelete.ts`). The reminders tables,
   `recruit_settings`/`recruits`, and the four `news_*` tables are kept
   forever, member and character names included. Their sends fail, pause
   and stay paused. **Decided: yes**, as the other four areas do
   (task 1.3). Being re-invited then starts empty, as it already does for
   collections and bridges.
2. **Should opening the trial members' stream count towards an account's
   budgets?** Decision 0039 names the collection, automations and
   Lodestone streams, but the trial members' stream (#254) came after it.
   Like a collection's stream, opening it doesn't fetch the member (it
   asks only for entries' authors' names, through `memberNames`' shared
   budget, as a collection's stream does).
   **Decided: neither budget, as for collections.** Today it counts
   towards the 120, as 0039's "every signed-in read" has it, so exempting
   it supersedes that part of 0039. That needs a short record of its own
   with task 1.2: Context and Consequences drafted, its Why left as
   `TODO(Alex)`, and a Revisit when line.
3. **Split `ffxiv/lodestone/storage.ts` (578 lines)?** Its `news_events`
   queries would move to an `eventStorage.ts`. AGENTS.md says "one
   `storage.ts` per feature", so this needs that rule reworded.
   **Decided: not now.** The file is long but does one thing, and
   task 2.1 already shrinks its callers.
4. **Test the shared load failures once?** Each `/app` page's test
   repeats the same three cases (unreachable then Try again, signed out,
   not found). Once task 2.8 gives them one hook and one component, those
   could be tested once there, with one smoke test per page.
   **Decided: keep the per-page tests.** Dropping them loosens the
   suite, which AGENTS.md forbids without your agreement, and they cost
   little.

## Part 1: fixes the review found

### ~~1.1 The Fix times and Remove event buttons ask Discord, not the cache~~ (done, #262)

- Branch `claude/fix-auto-event-asks-discord`.
- `ffxiv/lodestone/eventButton.ts:410` (`autoEventOf`) calls
  `scheduledEvents.fetch(event.event_id)` without `force`. In discord.js
  14.27 that returns the cached event. So an event deleted while the
  gateway missed it still opens Fix times' form or Remove's
  confirmation. #252 fixed the same bug for Create event, at line 120.
- Fix: pull #252's check out as `askEventExists(guild, id, waitMs?)`,
  returning `'there' | 'gone' | 'unknown'`, and use it in both places.
- About 30 lines. Restarts the bot.

### ~~1.2 Live streams don't count against the 120 reads~~ (done, #263)

- Branch `claude/fix-stream-openings-uncounted`.
- `dashboard/app.ts:381`'s `STREAM_PATH` matches only a collection's
  `/events`. Opening the automations' or the Lodestone section's stream
  therefore counts towards the 120 reads, which decision 0039 says it
  shouldn't. Each reconnect after a deploy spends one of them.
- Fix: name the stream routes in an explicit list rather than a wider
  pattern. A pattern for every `…/events` `GET` would also exempt any
  later read whose path happens to end that way, and
  `POST …/ffxiv/lodestone/events` already does. Leave the list's routes
  out of the 120. Keep 0039's 30 for the automations and Lodestone
  streams, and leave the trial members' out of both budgets (question 2), with
  its record. Add a test per
  stream, and one tying the list to `ROUTE_ACCESS`.
- About 10 lines. Restarts the bot.

### ~~1.3 Leaving a server deletes its reminders, `/recruit` and Lodestone data~~ (done, #264)

- Question 1 answered yes. Branch `claude/fix-guild-delete-every-area`.
- Add `src/reminders/events/guildDelete.ts` and
  `src/ffxiv/events/guildDelete.ts`, each calling a `deleteGuild…` in
  its area's `storage.ts`, in one transaction, on `GuildDelete` and not
  on an outage, like `collections/events/guildDelete.ts`.
- Update the README's Features and Project Structure.
- About 80 lines. Restarts the bot.

### ~~1.4 An index for the follow-ups' due query~~ (done, #265)

- Branch `claude/fix-recruits-due-index`.
- `getDueRecruits` (`ffxiv/recruit/storage.ts:206`) runs every 60 s and
  scans all of `recruits`, which keeps resolved rows forever. EXPLAIN
  shows `SCAN r` plus a temporary B-tree for the sort.
- Fix: a new migration appending
  `CREATE INDEX recruits_due ON recruits (due_at, id) WHERE status = 'pending'`.
  It's additive. Add a test that the query plan uses it.
- About 10 lines. Restarts the bot, and the migration runs on startup.

### ~~1.5 `/app` checks streamed data, and one broken page doesn't blank the site~~ (done, #266)

- Branch `claude/fix-app-checks-streamed-data`.
- `web/src/liveData.ts:79,133` passes the stream's and the poll's JSON
  to the page `as T`. `askBot` checks every answer with the data
  module's guard. The live data skips that, for the automations,
  collection, Lodestone and trial members pages.
- `/app` also has no error boundary. So a deploy that changes a
  section's shape throws during render and blanks the whole site.
- Fix:
  - `openLiveData` takes `isData`. Data that fails it counts as a
    failed stream. Two guards exist: `isLodestoneSection`
    (`lodestone.ts:275`) and `isPage` (`automations.ts:108`). Two are
    new: the trial members' section (`trialMembers.ts` checks only
    `isAdded` and `isChanged` answers) and a collection's page
    (`collections.ts` checks only the list, join and tick answers).
  - A small error boundary around each page shows `LoadProblem` with a
    Reload link.
- About 120 lines. Publishes the site only.

### ~~1.6 Smaller fixes, one PR~~ (done, #267)

- Branch `claude/fix-small-review-findings`:
  - `/recruit edit` (`edit.ts:43`) on `'gone'`, and `/recruit snooze`
    (`snooze.ts:25`) on any refusal, return without replying. Discord
    then shows "The application did not respond". This is nearly
    unreachable, but costs a line each.
  - `/recruit resolve` and `/recruit remove` call storage directly
    instead of `trialMembers.ts`, which add, edit and snooze use. Then
    the command and the page apply one set of rules.
  - The follow-ups and notices-channel forms stay editable while
    saving, so the answer overwrites what was typed meanwhile. Wrap them
    in `<fieldset disabled={saving}>`, as BridgeSettingsPage does.
    (Done as `disabled={saving}` on each control instead: these forms
    have nothing to put in a legend, so the fieldset would be an
    unnamed group, and `base.css` draws a border around every fieldset.)
  - On the FFXIV page, `LodestoneSection.tsx`'s fieldsets carry an
    `aria-labelledby` pointing at their own `<legend>`, which already
    names them, so a screen reader may announce the name twice. Drop the
    attribute. No visible text changes.
  - A failed command logs a bare `console.error(error)`
    (`core/events/interactionCreate.ts:85`). Name the command and the
    server, as every other failure log does.
- About 30 lines. Restarts the bot and publishes the site.

## Part 2: refactors (no behaviour change)

Ordered so each one makes the next smaller. Sizes are production lines.
Moved code counts twice, once removed and once added.

### ~~2.1 One module for the bot's Discord events (`lodestone/postEvent.ts`)~~ (done, #268)

- After 1.1. Branch `claude/refactor-lodestone-post-event`.
- `eventButton.ts`, `autoEvents.ts` and `maintenanceEvents.ts` each
  repeat three things:
  - the name, description and location limits;
  - the `scheduledEvents.create` options (GuildOnly, External, the URL
    or "The Lodestone" as location);
  - the "create, then `recordNewsEvent`, log 'made but not recorded'"
    block.
- `eventButton.ts:88` and `newsEmbed.ts:56` both build the event link.
- About 11 places write `isRefusedByDiscord(error) && error.code === X`.
  Add `discordRefusalCode(error)` to `core/discord.ts`, which
  `minecraft/downMark.ts` can use too.
- About 120 lines, roughly 45 fewer in all.

### ~~2.2 Ping roles and channel choices shared, not imported across features~~ (done, #269)

- Branch `claude/refactor-ping-roles-shared`.
- `lodestoneSettings.ts` imports `canPing` and `FollowUpRole` from
  `recruit/followUpSettings.ts`, so one feature depends on another.
- The role check (`categoryRefusal` and `followUpRefusal`) and the
  pingable-role list are copies.
- There are three channel-choice loops: `core/postChannels.ts`'s
  `channelChoices`, follow-ups' text-only one and Lodestone's with
  `botMissing`.
- Move `canPing`, a `pingRoleRefusal` and `pingableRoles` into
  `core/postChannels.ts`, and give `channelChoices` a type filter and a
  per-channel extra.
- `readFollowUpChange` re-implements `trialMembers.ts`'s `isDays`.
  Export one `isFollowUpDays` from `recruit/storage.ts`, beside its
  limits.
- About 80 lines.

### ~~2.3 One capped fetch for outside sources~~ (done, #270)

- Branch `claude/refactor-fetch-capped`.
- `lodestoneNews.ts:130-158` and `lodestoneFeed.ts:252-275` repeat the
  same steps: the timeout, refusing redirects, cancelling on not-ok,
  `readCapped` and the error mapping.
- Make it one `fetchCapped(url, …)` in `core/readCapped.ts`, for any
  source under decision 0036.
- About 50 lines.

### ~~2.4 `dashboard/ffxivRoutes.ts`: Lodestone's routes in their own file~~ (done, #271)

- Branch `claude/refactor-lodestone-routes`.
- The four Lodestone admin `POST`s and `/test` repeat one shape: read
  the body, validate, `adminAfresh`, apply, `pageOf`. Give them a
  `lodestoneWrite` helper, like the existing `rowAction`.
- Move `registerLodestoneRoutes` into `dashboard/lodestoneRoutes.ts`.
- Dead code goes in the same PR:
  - `setNewsLocale`, which only tests call. Its cases in
    `test/ffxiv/lodestone/storage.test.ts` and two other files switch
    to `setNewsGeneral` with their expected values unchanged, and the PR
    says so;
  - the `export` on names nothing else imports (`botMissingIn`,
    `POST_TIME_ZONES`, `MAX_AHEAD_MS`, `followUpMessage`, `feedUrl`,
    `DEFAULT_LOCALE`, `ffxivPage`).
- About 250 lines, mostly moved.

### ~~2.5 One `RouteDeps` and one fresh-check helper for the dashboard's route files~~ (done, #272)

- Branch `claude/refactor-route-deps`.
- `automationsRoutes.ts` and `ffxivRoutes.ts` take options that share 8
  fields under different names:
  - `switchLimit` and `settingsLimit`;
  - `requireAdmin` and `requires`;
  - `guildOf` and `guildIn`.
- Decision 0012's fresh check is written five ways: `refusedAfresh`,
  an inline `fresh?.admin`, `adminAfresh` twice, and `memberIn` in
  pairing.
- One `RouteDeps` type, and `dashboard/routeGuards.ts` with
  `afresh(c, right, { member })`.
- The answers stay as they are today: 404, and 403 `timed-out` only on
  collections. Making them one shape is a behaviour change, and `/app`'s
  error texts depend on it, so it's left for later.
- `jsonLimit(bytes)` in `requestBody.ts` replaces 8 copies of
  `bodyLimit({… 413})`, and `idParam(c, name)` the three id readers.
- As done: `afresh` took the checks answering a 404 with the server
  (both `adminAfresh`es, the notices channel's, follow-ups', trial
  members'). Kept: collections' `refusedAfresh` (its 403s), pairing's
  `memberIn`, and `app.ts`'s checks that need no server, which `afresh`
  would give a server check (2.6 splits them out). `jsonLimit` replaced
  nine copies; `idParam` two readers, `/recruit`'s keeping its own rule
  (no 0, no leading zeros).
- About 150 lines.

### ~~2.6 `dashboard/app.ts` split by area, one PR each~~ (done, #273 to #277)

- After 2.5. `app.ts` is 1845 lines, with 69 routes in one closure.
- Each group moves word for word into a `register…Routes(app, deps)`
  file, as `automationsRoutes.ts` did:

  | PR | New file | About |
  |---|---|---|
  | ~~2.6a~~ (done, #273) | `settingsRoutes.ts` | 140 |
  | ~~2.6b~~ (done, #274) | `minecraftAccountsRoutes.ts` (member tier, 0014) | 140 |
  | ~~2.6c~~ (done, #275) | `minecraftRoutes.ts`, first part: the bridge list, settings and players | 220 |
  | ~~2.6d~~ (done, #276) | `minecraftRoutes.ts`, second part: pairing, regenerate and remove | 200 |
  | ~~2.6e~~ (done, #277) | `collectionsRoutes.ts` | 470 |

- `ROUTE_ACCESS` stays in `app.ts`: one deny-by-default list is easier
  to review than lists spread over several files, and its test reads it.
- What stays in `app.ts` (about 450 lines): the options, the
  middleware, the guards, auth, the server list and reminders.
- 2.6e is the one over 600: about 940 counted lines, all of it moved.
  It can't be thinner, because the collections' routes share one
  closure's helpers (`buildPage`, `refusedAfresh`, `storageRefusal`,
  the members' names). Splitting them across two PRs would leave half
  the routes calling helpers in another file for one deploy, which is a
  change of its own, not a move. Its PR says so, as #232 did, and the
  reviewer marks it a deep-read candidate.
- A shared `test/dashboard/fixtures.ts` (`signedIn`, `auth`, nine and
  eleven copies today) and splitting `servers.test.ts` (2607 lines)
  along the same lines go in 2.6c and 2.6d. These are tests, so they
  don't count towards the size.

### ~~2.7 `eventButton.ts` (566 lines) split by button~~ (done, #278)

- After 2.1. Branch `claude/refactor-event-button-split`.
- Split into three files:
  - `eventForm.ts`: the time zones, the form and reading it;
  - `createEventButton.ts`: C4;
  - `autoEventButtons.ts`: Fix times and Remove event.
- About 450 lines, all moved.
- As done: `askEventExists`, which both buttons ask, went to
  `eventForm.ts` with the form. The tests split the same way, into
  `eventForm.test.ts`, `createEventButton.test.ts` and
  `autoEventButtons.test.ts`. Counted, it's 1130 lines (578 added, 552
  deleted): splitting a file counts every line twice, which the estimate
  above left out.

### ~~2.8 `/app`: one load hook, one failure, one text for request problems~~ (done, #279)

- Branch `claude/refactor-app-load-hook`.
- 17 pages copy the same load effect (a `stale` flag, load, set, an
  `attempt` counter for Try again). Most then copy the same
  `LoadProblem` block.
- 13 `problemText` functions repeat the `too-many-requests`,
  `unreachable` and `failed` sentences. `MinecraftAccountsPage.tsx`
  already has `requestProblemText`, but doesn't export it.
- Add `useBotLoad(load, deps)` → `{ loaded, retry, replace }`,
  `<LoadFailure>` in `ui.tsx`, and a shared `requestProblemText`.
- Two pages word these differently (`CommandAccessSection`,
  `HomePage`). They keep their own words, so nothing a user reads
  changes.
- Shared `web/test/fakeBot.ts` (`json`, `answering`, `bot`, copied into
  10 to 17 tests).
- About 300 lines, mostly removed.
- As done:
  - `useBotLoad(load, deps, onLoad?)` takes the page's own state shape,
    so no page's render changed. `onLoad` covers what a page sets from
    the answer besides (a form's first values). Its deps are checked at
    each call by exhaustive-deps (`additionalHooks`).
  - 12 pages use it. Five keep their own effect, each for a reason:
    - `CollectionsListPage` goes to the only collection instead of
      showing the list;
    - `PairingPage` sets three states from the answer;
    - `CommandAccessSection` loads per check asked;
    - `LodestoneSection` opens its stream (2.10);
    - `ServerNav` keeps the last summary while loading.
  - `LoadFailure` covers six pages. The others have a different way out
    (Catalog's, Regenerate's, the collections') or always offer Try again.
  - `requestProblemText` replaced 11 copies. HomePage and
    LodestoneSection keep their own words.
  - `fakeBot.ts` has `json` and `answering`, eight copies each. The
    tests' `bot` fakes differ in shape, so they stay.
  - 653 counted lines (282 added, 371 deleted), just over 600 and 89
    fewer in all. The three pieces meet in the same pages' load and
    problem blocks, so shipping them apart would edit those 12 pages
    twice, for two approvals of one change.

### ~~2.9 `/app`: live sections, pickers and confirmations shared~~ (done, #291)

- After 2.8. Branch `claude/refactor-app-live-and-pickers`.
- Replace four copies of the live-section scaffold (`LIVE_TEXT`, the
  `deps` spread, and the "skip an answer older than the stream" counter)
  with `useLiveData(url, isData)`.
- `<ChannelSelect>`, `<RoleSelect>` and `pingLines` replace the follow-ups,
  notices, automations and Lodestone copies. `isChannelChoice` goes in
  `choices.ts`.
- `useConfirmFocus` replaces four copies of the confirm-then-focus
  effect.
- About 200 lines.
- Done:
  - `useLiveData(url, isData, deps, onData?)` → `{ data, status,
    setData, since }`. `since()` replaces the counter. `url` is null
    until Lodestone's first load answers, which keeps that load ahead
    of the stream. `liveStatusText('page' | 'section')` holds the five
    states the four word alike; each keeps its own `connecting`,
    `live` and `not-found`.
  - `ChannelSelect` takes each page's note after a channel's name, as
    automations says "can't post here yet" and Lodestone lists what
    the bot lacks; `RoleSelect` lists names, or with `ping`, mentions.
    The leading options (None, Off, No one) stay each page's. Nothing
    a user reads changes.
  - `isChannelChoice` replaced `followUps.ts`' and `noticesChannel.ts`'
    copies. Lodestone's choices carry `botMissing`, so its check
    stays.
  - 574 counted lines (324 added, 250 deleted), more than the 200
    guessed: the call sites are rewritten as well as removed, and the
    new modules carry their doc comments.

### 2.10 `LodestoneSection.tsx` (695 lines) split by form

- After 2.9. Branch `claude/refactor-lodestone-section-split`.
- Move its text helpers (labels, `PAUSES`, `problemText`,
  `statusLines`) into `lodestoneText.ts`, where `statusLines` can get
  unit tests.
- Give each form its own component, keeping its own draft:
  `RegionForm`, `CategoryFieldset`, `MaintenanceEventsForm` and
  `AnnouncementsForm`.
- The parent keeps the section, status and `act`.
- About 700 lines, nearly all moved, so it is over 600. It can't be
  thinner: the four forms share the parent's state and `act`, so moving
  only some of them would leave a half-split component for a deploy
  with props written twice. The text helpers alone (about 190 lines)
  could go first, so if the reviewer finds 700 too much to read, that
  becomes 2.10a and the forms 2.10b. The reviewer marks it a deep-read
  candidate either way.

### 2.11 Hygiene, one PR

- Branch `claude/refactor-time-constants-and-exports`.
- `DAY_MS`, `HOUR_MS` and `MINUTE_MS` are defined in 10 files, and
  `60_000` is written inline in 6 more. Put them in one
  `core/time.ts`.
- Drop `export` from the remaining names nothing imports:
  `RUNS_PER_POLL`, `SPEC_VERSION`, `needsMessage`, `DEFAULT_CATEGORY`,
  `redirectUri`, `canManageRole`, `FETCH_PERIOD_MS`, `MIN_BACKOFF_MS`,
  `MIN_PASSWORD_LENGTH`, `encodePacket`, `emojiOf`, `HELPER_ROUTES`,
  `EMBED_OPTION_DESCRIPTION`, `AFTER_SNOOZE_SEND_MISSED`, and the
  `*Url` functions in five `web/src` modules.
  - Check each against `test/` first: a test that imports one keeps it,
    renamed `__…ForTests` if only tests use it.
- In Lodestone and `ffxivRoutes.ts`, about 15 logs pass the whole
  discord.js error. Log `describeDiscordFailure` instead, as newer code
  does. Nothing leaks today (those URLs carry no token), so this is
  consistency only.
- About 120 lines.

## Left out, and why

- **Pruning resolved trial members.** `recruits` keeps resolved rows,
  which is what the index in 1.4 makes cheap. Deleting them after N days
  is a product decision, so it goes to the roadmap's Later rather than
  here.
- **Making the dashboard's refusals one shape** (404 vs 403
  `timed-out`). This is a behaviour change across `src/` and `web/src`,
  so it's left until a feature touches those texts.
- **Coverage gaps.** `dashboard/ffxivRoutes.ts` (75% of branches),
  `lodestone/autoEvents.ts` (82%) and `automations/events/ready.ts` (0%)
  get their tests in the PR that touches them (2.4, 2.1) rather than in
  a test-only PR.
- **Dependencies.** Root `npm audit` reports one low-severity hono
  advisory, in the AWS Lambda adapter, which the bot doesn't use.
  Dependabot's #258 (hono 4.13.28) fixes it, so merging that is enough.
  Major upgrades (hono 5, dotenv 18, age-encryption 0.4) are each a
  decision of their own, not a refactor.
- **`onNewsPosted`** has no listener. Decision 0030 asked for the hook,
  so it stays.
- **`formTokens.ts`** is still used by pairing and regenerate, so it
  stays.
- **`minecraft/bridgeSettings.ts`'s form names** (`readSettingsForm`, a
  compatibility path for pages loaded before two fields existed): left
  until `/app` always sends both fields, which needs the owner to agree
  that an old tab may break.
