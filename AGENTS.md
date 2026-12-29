# AGENTS.md

Project instructions for every AI coding agent working here: Claude Code
(which reads them through `CLAUDE.md`), Codex CLI, Antigravity CLI or any
other. Personal working-style preferences live in `CLAUDE.local.md`
(gitignored). Current status and next steps live in `docs/roadmap.md`:
read it when starting a task. Where the work in progress stands lives in
`docs/status.md` (see Handoff between agents). `README.md` is the
reference for features, commands, behaviour, setup and deployment; read
it before changing any of those, and update it in the same PR when they
change. Its Project Structure names every file in `src/`, `test/` and
`web/src/` under its own folder (a folder with nothing under it, or one
whose comment says "one file per", sums its files up);
`test/projectStructure.test.ts` fails on a file left out or a name that
no longer exists.

## What this is

A Discord bot (discord.js v14, TypeScript, SQLite through `better-sqlite3`)
that posts periodic reminders to server channels and, for users who opt
in, by DM. It runs 24/7 on an Oracle Cloud "Always Free" VM as the
systemd service `discordbotshrimp`. Commands are registered globally, so
it works in any server it's invited to and in DMs.

It is live: **merging to `main` deploys to production** (see Workflow).

## Decision records

`docs/decisions/` holds one record per decision that shapes the bot or
the workflow, indexed in its `README.md`.

- Before changing an area a record covers, read the record.
- Don't quietly go against one. Propose a new record that supersedes it,
  in the PR that changes course, and say so in the PR.
- Never write a record's **Why**: draft Context and Consequences from the
  history and leave the Why as `TODO(Alex)` for the owner.
- From [decision 0037](docs/decisions/0037-prs-sized-by-what-can-ship.md):
  a change that adds or widens who
  may do what (the tiers, sign-in, sessions, a new kind of route or
  guard), secrets or cryptography (the backups' encryption), the bot's
  Discord permissions or intents, or input from outside the bot (a
  third-party feed or API) links a record whose **Threat model** covers
  it (0034 to 0036 cover the tiers, automations and the Lodestone
  sources) or adds one, before or with its first code PR. It names the
  standard tools it relies on (Discord's OAuth and permissions, TLS,
  `allowedMentions`) and every custom piece. A threat a record doesn't
  name goes in a new record, since an accepted one isn't rewritten.
- Also from 0037: every new record says in its Consequences what the design can't do or
  how far it scales (in-memory state means one process), and ends with a
  **Revisit when** line naming concrete triggers.

## Commands

- Install: `npm ci` (`better-sqlite3` 13 ships prebuilt binaries, so it
  compiles only on a platform without one)
- `npm run lint`: ESLint with typescript-eslint's recommended rules, and
  `no-floating-promises`/`no-misused-promises` (type-aware) on `src/`
- `npm run format` / `npm run format:check`: Prettier (tabs, single quotes,
  120 columns; JSON at 2 spaces; Markdown not formatted)
- `npm run typecheck`: `tsc --noEmit` over `src/`, then `tsc -p test` over
  `test/` with the same options (`test/tsconfig.json`), as Vitest strips
  types without checking them
- `npm test`: Vitest, `test/**/*.test.ts`, against an in-memory SQLite
  (`test/setup.ts` sets `DB_PATH=':memory:'`); `npm run test:coverage`
  adds coverage (report in `coverage/`); `npm run test:watch` watches
- `npm run dev` / `npm start`: run the bot (`--watch` / once). Both log in
  to Discord with the token in `.env`; ask before running them. The
  owner may be running one as their own macOS user, which nothing here
  can see (`docs/AGENT_USER_SETUP.md`).
- `npm run deploycommands`: registers every command globally for the
  application in `.env`. Ask before running it.
- `web/` (the dashboard's `/app` site) has its own `package.json`,
  lockfile and ESLint config: `npm --prefix web run lint`, `typecheck`
  (the app and tests, then `vite.config.ts` with Node's types), `test`
  (Vitest in jsdom), `build` (into `web/dist/`), `dev` (Vite, passing the
  bot's paths, `web/botPaths.ts`, to a local bot), and `preview` (builds,
  then serves the build on `127.0.0.1:4173` for the development
  hostname, `ORACLE_CLOUD_DEPLOYMENT.md` section 15). Never run `wrangler deploy` or
  anything that publishes it: only the deploy job does.
- `scripts/check.sh`: everything CI's `test` job runs, one line per step,
  full logs in `.logs/`. Done means it passes.
- `scripts/pr-size.sh [base]`: the branch's changed lines of production
  code as decision 0037 counts them (tests, Markdown, fixtures,
  snapshots and lockfiles left out), uncommitted and untracked files
  included, against `origin/main` unless given a base. Run it while
  planning a cut and before the review; past 600, the plan says why.
- `scripts/new-worktree.sh <branch>`: the next task's worktree (see
  Workflow); `scripts/setup-worktree.sh` (`npm ci`, in the root and in
  `web/`, and the main checkout's `.env`) runs inside it.
- `scripts/dev-hostname.sh`: the development hostname (the local-dev
  bot, the preview and the tunnel; `ORACLE_CLOUD_DEPLOYMENT.md` section
  15). It logs in to Discord and puts the dashboard on the internet: ask before
  running it. It's the owner's only: agents' macOS user can't read the
  tunnel's credentials (decision 0047).
- `scripts/cleanup-merged.sh [--apply]`: after a merge, lists (or with
  `--apply` removes) worktrees and local branches whose PR merged,
  stopping a development hostname running from one first.

## Architecture rules

- Node runs the TypeScript in `src/` directly (type stripping, Node 24);
  there is no build in the bot's run or deploy path (`web/`, the `/app`
  site, is built by Vite in GitHub Actions and never on the VM;
  decision 0019). So: relative imports name
  the `.ts` file (`./storage.ts`), and only erasable syntax is allowed
  (`erasableSyntaxOnly`: no `enum`, `namespace`, or constructor parameter
  properties). ESM only.
- `src/core/database.ts` is the only module that opens SQLite and owns
  the schema ([decision 0004](docs/decisions/0004-feature-storage-modules.md)).
  It opens the database on import (`DB_PATH`, else `bot.db` in the
  project root, from `databasePath()`, pinned by a test), creates the
  tables with `CREATE TABLE IF NOT EXISTS`, applies pending `MIGRATIONS`
  (one list for every area, versioned by `PRAGMA user_version`, one
  transaction, on startup;
  [decision 0002](docs/decisions/0002-schema-migrations-with-user-version.md)),
  then refuses to start if a table or column the same steps give a new
  database is missing (`schemaProblems`),
  and exports the handle, `closeDatabase` and `__resetForTests` (which
  clears every table SQLite lists, so a new table needs nothing there). Each area's
  `storage.ts` (`src/reminders/storage.ts`; one per feature in an area
  with several, such as `src/ffxiv/recruit/storage.ts`) is the only code
  that queries its tables, and owns their row interfaces and limits
  (`MIN_INTERVAL_MINUTES`, `MAX_INTERVAL_MINUTES`,
  `MAX_REMINDERS_PER_GUILD`). A schema change is a new migration appended
  to the list, never an edit to a `CREATE TABLE` or to a merged migration,
  since production's `bot.db` has run them. One that isn't additive
  (renames, drops, retypes a column) needs a plan agreed with the owner
  first. While the bot is pre-release (README's Status says so), that
  plan may be a reset instead: rewrite the `CREATE TABLE`s in
  `core/database.ts`, empty `MIGRATIONS`, and the PR's Deploys line asks
  the owner to delete production's `bot.db` before approving
  ([decision 0003](docs/decisions/0003-pre-release-schema-resets.md)).
  Row interfaces mirror the columns by hand; change both in the same
  commit. A write that changes what an `/app` page shows tells
  `src/core/liveUpdates.ts` its topic (`collectionTopic`) from its
  `storage.ts`, after the transaction and only when something changed, so
  the page's open streams read again
  ([decision 0020](docs/decisions/0020-live-updates-over-server-sent-events.md)).
- `src/` is grouped by area: `core/` (bot plumbing and Discord helpers
  any area may use), `reminders/`, `ffxiv/`, `minecraft/`,
  `collections/` (generic: nothing in it is specific to a game),
  `settings/` (a server's settings every feature reads: its admin and
  moderator roles, `tiersOf`, decision 0025) and `automations/` (rules
  admins build on the dashboard, a typed spec each, decision 0028),
  each holding its own
  commands, events, embeds and `storage.ts`.
  `dashboard/` holds the web dashboard, served on `127.0.0.1` behind
  `cloudflared` (decisions 0008 and 0009); no route of the bot's may
  start with `/app`, which Cloudflare serves from `web/` (decision 0019,
  checked by a test). Every route it serves is
  listed in `ROUTE_ACCESS` (`src/dashboard/app.ts`) as public, signed-in,
  admin, moderator, member or helper (the Minecraft helper's sealed routes under
  `/minecraft/`, `src/minecraft/helperRoutes.ts`), which a test checks. `/app`'s data is JSON under
  `/api/servers/:guildId` (`src/dashboard/collectionsApi.ts`), and the bot serves no page of its
  own but its message page (`src/dashboard/pages.ts`, decision 0038); its guards answer in JSON
  (401 signed out); one `Origin` check covers every `/api/` request that changes something
  (decision 0019), and Hono's form CSRF check covers `/logout` alone; a route about one server
  goes under `/api/servers/:guildId`, where the guard admits any member there
  ([decision 0014](docs/decisions/0014-any-member-reaches-their-own-minecraft-accounts.md))
  before its handler runs, and the route itself requires its own:
  `requires('admin')` (the server's admins: its owner, Administrators,
  admin roles, and Manage Server if the server counts it; its settings,
  reminders and Minecraft bridges;
  [decision 0025](docs/decisions/0025-server-settings-admin-and-moderator-roles.md),
  whose settings route itself checks that only the owner and
  Administrators change who the admins are),
  `requires('moderator')` (the
  admins and the moderator roles: features' actions on other members, such
  as a collection's entries) or `requires('member')` (nothing
  more: the member's own Minecraft accounts). A route that changes something
  checks the member afresh, not the 30 s answer (decision 0012):
  `rightsIn(…, { fresh: true })`, or pairing's own fetch
  (`minecraft/dashboardPairing.ts`).
  `src/index.ts` and `src/deploy-commands.ts` stay at the top of `src/`:
  the VM's systemd unit starts `./src/index.ts`, so moving it would leave
  the bot down after the deploy.
- `src/reminders/snooze.ts` holds what `/reminder snooze` and `/remindme`
  share: the duration and after-snooze choices, and how a snooze is
  described. `src/reminders/options.ts` holds the option builders
  `/reminder` and `/remindme` share (`interval`, `message`, `embed`) and
  `/reminder`'s `label`.
- `/reminder`'s subcommands are one file each in
  `src/reminders/subcommands/`, default-exporting
  `{ name, build, execute }` (`ReminderSubcommand` in its `helpers.ts`).
  `reminder.ts` registers them from its `SUBCOMMANDS` list, in that order,
  and routes to them by name; a test fails if a file there is missing from
  the list.
- Commands: one file per command under `src/<area>/commands/`,
  default-exporting `{ data, execute, cooldown? }`
  (`src/core/types/command.ts`). `src/core/loadCommands.ts` loads every
  `.ts` file there, for both `index.ts` and `deploy-commands.ts`, and
  `index.ts` loads every `.ts` file in `src/<area>/events/`, each
  default-exporting an `Event` (`src/core/types/event.ts`, written
  `satisfies Event<Events.X>` so `tsc` checks the handler's arguments);
  anything else (helpers, subcommand handlers) goes outside those two
  folders. A
  changed `data` (name, options, permissions) reaches users only when
  commands are re-registered, which the deploy does. Commands that change
  server settings set `setDefaultMemberPermissions` and
  `setContexts(InteractionContextType.Guild)`. Replies about settings are
  ephemeral (`MessageFlags.Ephemeral`).
- `src/core/scheduler.ts` runs a list of named checks (`ScheduledCheck`:
  `{ name, run(signal) }`) every 60 s, skipping one still running from the
  last poll, logging one that throws, and aborting their signal on
  `stopScheduler`, which waits for them. `ready.ts` passes the list; an
  area adds a check to it (`dueReminderChecks(client)` from
  `src/reminders/dueReminders.ts`), closing over the client it needs. The
  reminder checks ask for due reminders (`last_sent_at + interval <= now`,
  in SQL) and send them one by one. One failed send must not stop the
  batch, crash the process, or retry faster than the reminder's own
  interval when Discord has refused it for good.
- `src/reminders/statusEmbed.ts` builds, replaces and refreshes the
  `/reminder status` embed; anything that changes a server's reminders
  calls `refreshGuildStatusMessage` afterwards.
- `src/core/shutdown.ts` handles SIGTERM/SIGINT (systemd restarts on
  deploy): stop the dashboard's server (`src/dashboard/server.ts`,
  answering the Minecraft helpers' held polls at once and ending `/app`'s
  live streams with a `restarting` event (`src/dashboard/liveStreams.ts`),
  then finishing requests under way, for up to 2 s), stop the scheduler,
  destroy the client, close the database, in that order. Nothing may
  touch the database after it closes.
- Tests are Vitest in `test/`, mirroring `src/`. Discord objects are small
  fakes built from `vi.fn()`s (`test/mocks.ts`, `test/mockInteraction.ts`), cast with
  `as unknown as Client` / `as never`, except where a function takes a
  narrow interface of what it uses (`SchedulerClient`,
  `StatusMessageClient`, `EmojiClient`), which the fakes fit; the scheduler and its checks are
  tested through `startScheduler` with fake timers, not by exporting their
  internals.
  Test-only helpers are exported as `__…ForTests` and never used in `src/`.
- Comments say why, not what: the reason, the constraint, the incident
  behind a choice. Don't add comments that explain the language or the
  discord.js API, or commented-out code.

## Hard constraints

- Never run anything against the production bot. Local `.env` holds the
  separate local-dev application's token; two processes on one token
  double every reminder (README's warning). Don't `ssh` to the VM or
  restart the service: production changes only through a merged PR.
- Free tiers only (Oracle Cloud Always Free, GitHub Actions). Never
  configure or suggest anything that needs a payment method. The one
  exception is registering and renewing the owner's domain,
  `alexle.dev`, at Porkbun
  ([decision 0008](docs/decisions/0008-dashboard-hostname-and-https.md)).
- CI's job id is `test` (`.github/workflows/ci.yml`); the `main` ruleset
  requires that check by name, so don't rename it. Don't add `paths:`
  filters to its triggers.
- Node 24 (`.nvmrc`, `engines`), like the VM and CI.
- TypeScript stays on `~6.0` until typescript-eslint supports 6.1 and up
  (8.x stops below 6.1); wol-character-panel is on 6.0 for the same reason.
- Adding a runtime dependency is a design decision for the owner, not an
  implementation detail. The owner chose `hono` and `@hono/node-server`
  for the dashboard on 2026-11-23
  ([decision 0009](docs/decisions/0009-dashboard-on-hono.md)), and
  `age-encryption` for encrypting the off-VM copies of `bot.db` on
  2026-11-24 ([decision 0011](docs/decisions/0011-off-vm-backups.md)).

## Workflow

- `main` has a ruleset: changes go through a PR, the `test` check must
  pass on a branch that is up to date with `main`, and force pushes and
  deletion are blocked. Branch off `main`, PR, CI green, owner merges.
  Never push to `main`. Keep PRs small, one change each; a large change
  is a series of them, each passing the checks. When one PR needs
  another that hasn't merged, base it on that branch and say so; GitHub
  retargets it to `main` when the first merges.
- Size PRs by what can ship
  ([decision 0037](docs/decisions/0037-prs-sized-by-what-can-ship.md)):
  a PR is one behaviour a user or
  the owner can see work once it deploys, at most about 600 changed
  lines of production code (`src/`, `web/src/`, scripts and config).
  Tests, Markdown, fixtures, snapshots and lockfiles don't count: tests
  are as long as the behaviour needs, and a PR isn't cut thinner to
  test less. A fix
  stays as small as it is; don't pad it or bundle unrelated fixes to
  reach a size, and don't split one change into tiny PRs that only make
  sense together. Cut a feature into thinner
  behaviours, each with its bot side and its page together (one route
  and its section, one button and what it does), not into a "bot's
  side" and a "page's side" that only work together. Split by layer only
  when the first part is useful on its own (a command, a migration
  another PR needs) and say so in the plan. Over 600 lines of code,
  the plan says why the behaviour can't be thinner, and the reviewer
  marks the PR a deep-read candidate. Each PR is a deploy the owner
  approves, so two PRs that only ship together cost two approvals for
  one change. A PR stacked on another (above) is fine when its base
  ships on its own.
- Merging deploys: the `deploy` job runs after `test` on every push to
  `main`, waits for the owner's approval (the `production` environment),
  then on the VM resets to `origin/main` and, unless nothing outside
  `web/` but Markdown (docs) changed since the commit in
  `~/.shrimp-bot-deployed`, runs
  `npm ci`, restarts the service, re-registers commands and waits until
  60 s after the restart for the bot to log in (the `Ready! Logged in as`
  line); the job fails if either step did. Then it publishes the `/app`
  site from the runner with Wrangler when `web/` changed since the commit
  Cloudflare's last deployment names (decision 0019). Write each PR's
  Deploys line with that in mind: say whether it restarts the bot,
  publishes the site, or both.
- An agent's branch is `<agent>/<type>-<what-in-kebab-case>`: the agent
  doing the work (`claude`, `codex`, `agy`), then the type matching the
  PR title's: `feat`, `fix`, `docs`, `test`, `ci`, `refactor`, `chore`,
  `deps` (`claude/feat-dark-mode`). A branch made by hand drops the agent
  part (`feat/dark-mode`)
  ([decision 0026](docs/decisions/0026-agent-handoff-through-status-file.md)).
  PRs are squash-merged
  ([decision 0001](docs/decisions/0001-workflow-from-wol-character-panel.md)):
  the PR title and body become the one commit on `main`, so write the
  title like a commit subject (`fix: …`, `docs: …`).
- Labels, for sorting PRs later
  ([decision 0041](docs/decisions/0041-prs-labelled-as-quick-start-repo-labels-them.md),
  as quick-start-repo does): `.github/workflows/pr-title.yml` checks the
  title's type and labels the PR by it (`feat` is `enhancement`, `fix`
  is `bug`, `docs` is `documentation`, `deps` is `dependencies`, `ci` is
  `ci`, a `!` is `breaking`), following the title when it's edited. The
  agent opening it adds, with `gh pr create --label`, `documentation` to
  a PR of another type that changes these instructions, a decision
  record or a plan beyond its own Done entry, and `accessibility` to one
  that changes how a UI works with a keyboard or assistive technology.
  `deep-read` is the owner's alone, put on a PR they've deep-read (the
  reviewer only names a candidate); `agent:*` labels are for issues;
  triage labels (`duplicate`, `invalid`, `wontfix`, `question`, `help
  wanted`, `good first issue`) are the owner's. Agents never add or
  remove those.
- New tooling (dependencies, workflows, scripts, agents, skills, checks)
  only for a real bug or real friction, named in the PR; feature work
  comes first. Maintaining what exists isn't new tooling.
- Each task starts in a new worktree under `.claude/worktrees/`
  (gitignored): `scripts/new-worktree.sh <branch>` branches from the latest
  `origin/main` with no upstream, into `.claude/worktrees/<branch, / as ->`,
  and runs `scripts/setup-worktree.sh` there; then switch the session into
  it. With no upstream, a bare `git push` can't hit `main`; push with
  `git push -u origin <branch>`.
- Once the PR has merged and its remote branch is deleted, run
  `scripts/cleanup-merged.sh` (a dry run), then `--apply`. It removes only
  worktrees and local branches whose remote branch is gone and which are
  merged (an ancestor of `origin/main`, or for a squash merge, no further
  than the head of a PR merged into `main`, asked of GitHub with `gh`). A
  dirty worktree is refused. It skips the worktree it is called from.
  It stops a development hostname (`scripts/dev-hostname.sh`) running
  from a worktree it removes, and keeps a worktree anything else still
  runs from, naming it.
- Scratch files (probe scripts, logs) go in the worktree's `.logs/`
  (gitignored).
- Tests: never delete, skip, or loosen a test, or change its expected
  values, to make a check pass. If a test looks wrong, stop and report
  why. New behaviour gets new tests. Deleting code deletes its tests;
  say so in the PR.
- Stay inside the task: no drive-by refactors, renames, or new
  dependencies; list what you noticed instead.
- Commit in small logical steps; agents may commit and push their task
  branch (never `--force`). Only the owner approves, merges, and approves
  deploys.
- Agents work on GitHub as the machine account `AlexLe08-dev`
  ([decision 0044](docs/decisions/0044-agents-github-account-that-cannot-merge.md)):
  its token (`GH_TOKEN`, from the agents' macOS user's `~/.zprofile.local`;
  [decision 0047](docs/decisions/0047-agents-as-a-standard-macos-user-with-their-own-clones.md),
  setup in `docs/AGENT_USER_SETUP.md`) pushes their branches and opens their PRs,
  so the PR's opener, whose comments the reviewer reads as the agent's, is
  that account. The `main` ruleset counts only a code owner's approval
  (`.github/CODEOWNERS`: the owner), so the owner approves each agent PR
  before merging it. The token has no `workflow` scope
  ([decision 0046](docs/decisions/0046-agents-classic-token-public-repo.md)),
  so GitHub refuses a push that changes `.github/workflows/`: leave those
  changes to the owner and say so. Nor has it `read:org`, which `gh pr
  edit` needs: change a PR's title or body with
  `gh api -X PATCH repos/{owner}/{repo}/pulls/<n> -F body=@<file>`.
- Review, once the PR is open
  ([decision 0043](docs/decisions/0043-file-comments-then-review-on-the-open-pr.md)):
  - **File comments.** The agent re-reads the diff and posts one comment
    on each changed file: what changed and why it had to change this
    way. Use `gh api repos/{owner}/{repo}/pulls/<n>/comments` with
    `subject_type=file`, `path` and `commit_id` (the head); `gh pr
    review` is denied. Each is a short paragraph, a few sentences (about
    500 characters); one that runs longer splits into short paragraphs,
    and only a drastic change needs more than two. A bookkeeping file
    (`docs/status.md`, a plan's row) gets a sentence, and a file moved
    unchanged says what it came from and any substitution. A change that
    shouldn't be there, found while writing, is fixed before the review.
    An agent without `gh` puts the comments in the PR body instead,
    under each file's name.
  - **The reviewer.** The `reviewer` subagent (`.claude/agents/`) is
    given the worktree and the PR number. It reads the diff and the file
    comments, and checks that each comment says what the code does. Its
    report comes back to the agent, which fixes what it finds or says
    why not. It runs on Sonnet; the agent asks for Opus instead (Claude
    Code's Agent tool, `model: opus`) for a PR the reviewer would mark a
    deep-read candidate: one the threat-model rule covers, one over 600
    lines of production code, or one that changes the scheduler, startup
    or shutdown, `core/database.ts` or a migration, the deploy path, or
    `ROUTE_ACCESS` and its guards. A PR the Sonnet review marks a
    candidate unexpectedly is reviewed again on Opus
    ([decision 0045](docs/decisions/0045-reviewer-model-by-risk.md)).
  - **Replies.** On GitHub, the reviewer replies only to a comment that
    misstates the code, so the thread the owner reads corrects itself.
    Agreement and other findings go in its report.
  - **After the fixes.** The agent pushes them, rewrites any file
    comment they made stale so it describes the final diff (not "since
    then" notes added to the end), and adds a **Review** section to the
    PR body (the template has it): the model that reviewed (Sonnet, or
    Opus for a deep-read candidate), each finding, its severity, and what
    was done about it, fixed or why not, and the replies the reviewer
    posted. The review then outlives the session it ran in, and the
    model line shows how Sonnet's reviews compare (decision 0045).
- A change users can see updates the README's Features, Commands or
  Design notes in its own PR, not in a follow-up.
- The roadmap's Done entry goes in the feature's own PR, which also moves
  or removes its Next up or Later item (no follow-up commits after
  merging).

## Handoff between agents

More than one AI tool may work here, and one may pick up where another
stopped, for instance when a usage limit cuts a task short. They never
talk to each other; they hand off through this file, `docs/status.md`
and GitHub issues
([decision 0026](docs/decisions/0026-agent-handoff-through-status-file.md)).

- Before starting, read `docs/status.md` and the issue you were given.
- Work on a branch named for the agent: `claude/…`, `codex/…` or `agy/…`
  (Antigravity CLI), as in Workflow.
- Update `docs/status.md` in every commit, not only at the end: a limit
  can stop an agent mid-task, and the next one starts from that file.
  Replace its fields rather than adding a log; Git keeps the history.
- Open the PR, do its review (Workflow, Review), and stop there; never
  merge it or approve its deploy. The
  owner merges and approves deploys.
- Issues meant for an agent carry one label saying which: `agent:claude`
  (Claude Code), `agent:codex` (Codex CLI) or `agent:free` (a free tool,
  such as Antigravity CLI or Ollama).
