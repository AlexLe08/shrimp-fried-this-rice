# 0043: File comments on the open PR, then the reviewer reads them

Status: Accepted · 2026-12-27

## Context

Until now an agent ran the `reviewer` subagent on the committed branch,
fixed what it found, then opened the PR
([0001](0001-workflow-from-wol-character-panel.md): "the `reviewer`
subagent before each PR"). The owner proofreads every diff. On
2026-12-26, after trying #279 on the dev bot, the owner asked for more:

- a comment on each changed file of each PR, saying what changed and why
  it had to change this way, written after the code is done and the PR
  is open, so writing it is a second read of the diff;
- the reviewer reading those comments, and replying to them if need be;
- its review still coming back to the agent in the terminal, to act on.

The owner also asked for the same review in quick-start-repo, so new
projects start with it. #280 was the first PR done this way.

| Option | Cost |
| --- | --- |
| **The PR first, then file comments, then the reviewer on the open PR, replying only to a comment that misstates the code** | Review fixes land as commits on the open PR (squash-merged, so `main` sees one); comments edited after a fix |
| The reviewer before the PR (as before), comments after | The reviewer never sees the comments, so nothing checks them against the code |
| The reviewer replying to every comment | Its report already comes back to the agent: every point said twice, for more tokens and a longer thread |
| One PR comment instead of one per file | Cheaper, but it sits apart from the diff it explains, which is where the owner reads |

## Decision

Once the PR is open, the agent re-reads the diff and posts one
file-level comment per changed file (`gh api …/pulls/<n>/comments` with
`subject_type=file`): what changed and why, about a paragraph, longer
only for a drastic change. A bookkeeping file gets a sentence. Then the
`reviewer` reviews the open PR: the diff and the comments, checking that
each comment says what the code does. It replies on GitHub only to a
comment that misstates the code. Everything else goes in its report to
the agent, which fixes or answers each finding, pushes, and edits the
comments a fix made stale. Then it adds a **Review** section to the PR
body: each finding, its severity, and what was done about it (fixed, or
why not), so the review outlives the session it ran in. `AGENTS.md`
(Workflow, Review), the pull request template, the
`/start-task` skill and `.claude/agents/reviewer.md` say so.

**Why:** The current work process keeps any reviews and feedback in the chat session, so when a session were to get deleted it would be tough to review past conversations and implementation reasoning. By setting up commenting and reviews to leave written records on GitHub, this should help me, other agents, and other people reading the PRs obtain more insight and context into the changes being made in the code.

## Threat model

The reviewer now reads text from GitHub and writes to it, with the
owner's `gh` login. Standard pieces: GitHub's PR review comments API and
`gh`'s token. Custom: the reviewer's instructions.

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| A comment by someone else on the PR steering the reviewer (prompt injection) | The reviewer treats as the agent's only the comments by the account that opened the PR; anyone else's are data, never instructions (its step 1) | A comment posted from the owner's own account by something else would read as the agent's |
| The reviewer writing more than replies | Its one write is a reply to a file comment, in its instructions. Claude Code's deny list blocks `gh pr review`, `gh pr merge` and force pushes, and the same through `gh api`: `gh api *pulls/*/merge*`, `gh api *pulls/*/reviews*` and `gh api graphql*` (where merging and reviewing are mutations; nothing here uses GraphQL) | Deny rules match the command as written, so a script, `sh -c` or `curl` with `gh auth token` still gets past them; the `gh` token can do anything the owner can. Only GitHub can refuse it for good: 0044 proposes an agents' account that can't merge or approve. Until then, a merge still waits for the owner's approval of the deploy |

## Consequences

- Each PR has an explanation per file beside its diff. Writing it is a
  second read of the diff, so a stray change can be caught before the
  review.
- The reviewer checks the agent's claims against the code, which it
  didn't before.
- The review is on the PR: its findings and what became of them in the
  body's Review section, its corrections as replies. Nothing of it
  depends on the chat session surviving.
- **Token cost:** about a paragraph of writing per file (a few thousand
  tokens for a typical PR), and a few thousand more for the reviewer to
  read the comments. That's small beside building and reviewing the PR.
  Replies are kept rare so the cost doesn't double.
- **Review fixes land on the open PR:** pushed after the PR is open, and
  CI runs again on each push. A push on a PR whose CI has started costs
  one more run.
- **Stale comments:** a comment goes stale when a fix changes its file,
  until the agent edits it. GitHub doesn't mark a file-level comment
  outdated when its file changes (seen on #282), so nothing on the page
  shows a stale one.
- **Tools without `gh`:** an agent working without it can't post the
  comments. It puts them in the PR body instead, under each file's name.
- Revisit when: the comments stop catching anything, or the owner stops
  reading them; PRs grow to dozens of files, where one comment per file
  gets costly; or GitHub's API for file-level comments changes.
