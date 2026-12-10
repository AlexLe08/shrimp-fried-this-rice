# 0026: Agents hand off through `docs/status.md`, on branches named for the agent

Status: Accepted · 2026-12-10

## Context

The owner's multi-AI workflow plan (2026-12-08) adds other coding agents
beside Claude Code: Codex CLI as a backup when Claude's usage limits are
hit, and free tools (Antigravity CLI, a local model through Ollama) for
small jobs. A limit can stop one agent mid-task, and the next one has to
carry on without the first one's conversation. Codex CLI and Antigravity
CLI read `AGENTS.md`, not `CLAUDE.md`, so the rules they need lived in a
file they never open.

The same change went into the owner's other repositories the same day:
quick-start-repo (#4, its decision 0005), wol-character-panel (#81) and
the-portfolio-site (#120). Branches here were `<type>/<what>`
([decision 0001](0001-workflow-from-wol-character-panel.md)), which
doesn't say which agent made a branch.

## Decision

The instructions live in `AGENTS.md`, which `CLAUDE.md` imports. Agents
hand off through files, not to each other: `docs/status.md` says where
the work stands and is updated in every commit, each agent reads it and
its issue before starting, works on a branch named for itself
(`<agent>/<type>-<what>`, such as `claude/feat-dark-mode`; a branch made
by hand stays `<type>/<what>`), and opens a PR without merging it or
approving its deploy. Issues for agents carry an `agent:claude`,
`agent:codex` or `agent:free` label.

**Why:** As I gradually move to multi-agent workflows, this is the first step towards implementing it and finding out what works best and what can be improved. The main problem that this is trying to resolve is my main dependency on Claude alone for code work as well as more personal life tasks. Splitting tasks among other agents should help save token costs and improve development time past Claude's hour and weekly limits where possible. If handoffs through status.md lose work, or another agent's PRs need more fixing than they save then this would be revisited.

## Consequences

- Any agent can resume a stopped task from `docs/status.md` and the
  branch, in one prompt.
- The branch name shows which agent made a PR, which helps review and the
  owner's weekly handoff check.
- `docs/status.md` changes in almost every commit, so two branches open
  at once both change it and the second to merge has a conflict there to
  resolve. If that happens often, one file per branch would avoid it.
- Agents' branch names no longer follow decision 0001's `<type>/…`, so
  0001 is superseded in part (agents' branch names).
- A docs-only change like this one restarted the bot on deploy, as the
  deploy job restarted it for any change outside `web/`. Since #169 it
  leaves the bot running when only Markdown changed.
- Labels aren't stored in the repository; they were created once on
  GitHub.
