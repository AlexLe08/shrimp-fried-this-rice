# 0045: The reviewer on Sonnet, Opus for deep-read candidates

Status: Accepted · 2026-12-27

## Context

The `reviewer` subagent ran on the model of the agent that started it
(`model: inherit`), Opus here. With
[0043](0043-file-comments-then-review-on-the-open-pr.md) it reviews
every PR after it opens, so it's the main token cost of a PR's review.
On 2026-12-26 its three runs used about 45k, 52k and 68k tokens (#280,
#282, quick-start-repo #8). The file comments 0043 adds cost a few
thousand. Most of a run is fixed: reading `AGENTS.md`, the records it
needs, the diff, and `scripts/check.sh`'s summary. The owner asked for a
cheaper review that doesn't miss what matters.

| Option | Cost |
| --- | --- |
| **Sonnet by default, Opus for a deep-read candidate; no `check.sh` rerun on a Markdown-only diff CI has passed** | A subtler bug in a routine PR is likelier to slip past; the agent must judge "candidate" before the review |
| Opus for every review (as before) | The most thorough, and the most tokens on PRs that don't need it |
| Haiku for docs-only PRs too | Cheaper still, but too weak to check comments against code or records against rules |
| Skip the reviewer on docs-only PRs | Saves a run; loses the check that the comments and records match, which found real gaps on #282 |

## Decision

`.claude/agents/reviewer.md` sets `model: sonnet`. The agent asks for
Opus (`model: opus` in Claude Code's Agent tool, which takes precedence
over the agent file) when the PR is a deep-read candidate by the
reviewer's own rule: the threat-model rule covers it, it's over 600
lines of production code, or it changes the scheduler, startup or
shutdown, `core/database.ts` or a migration, the deploy path, or
`ROUTE_ACCESS` and its guards. The reviewer skips `scripts/check.sh`
when the diff is Markdown other than `README.md` (which a test reads)
and CI's `test` passed on the PR. A stacked PR, which CI doesn't run
until it targets `main`, still gets it. The PR body's Review section
([0043](0043-file-comments-then-review-on-the-open-pr.md)) names the
model that reviewed, so Sonnet's reviews can be compared with Opus's
over time. `AGENTS.md` (Workflow, Review), the pull request template,
the `/start-task` skill and the reviewer's file say so.

**Why:** Token use has been high throughout the project at times, so this is a method to try to help save on tokens with multi agents. In the future it is likely to start adding models from other sources such as Codex, Ollama, or Antigravity, who also come with multiple models to choose from. By getting an agent as Sonnet, we can start observing the results of this decision and how effective it is, and use it as a reference for further task splitting if needed with other models.

## Consequences

- Routine reviews cost less. The risky ones, the PRs the owner may
  deep-read, keep the strongest model.
- The agent judges "candidate" before the review, from the same rule the
  reviewer applies. If the Sonnet review then marks a PR a candidate the
  agent didn't expect, the agent runs it again on Opus.
- A subtle bug in a PR outside those areas is likelier to slip through.
  The owner's review, CI and the deploy approval are still there.
- Other tools (Codex, Antigravity) choose their own models. The rule is
  Claude Code's, and AGENTS.md names it as such.
- Each PR's Review section says which model reviewed it. A bug the
  owner's deep read or a later fix finds in a Sonnet-reviewed PR is
  then traceable, and is the evidence the first Revisit trigger needs.
- Revisit when: a Sonnet review misses something an Opus review would
  have caught; model prices or names change; or reviews of PRs the owner
  deep-reads stop finding anything Sonnet's don't.
