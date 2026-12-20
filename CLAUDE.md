# CLAUDE.md

@AGENTS.md

The instructions for every AI agent live in `AGENTS.md`; keep them there.
What is Claude Code's own: the `reviewer` subagent in `.claude/agents/`,
the `/start-task` skill in `.claude/skills/` (AGENTS.md's steps for a
task, in order, from the cleanup after the last merge to the PR) and, in
`.claude/settings.json`, shared permissions and `attribution` turned off
(no `Co-Authored-By`, "Generated with Claude Code" or session link in
commits and PRs, as in wol-character-panel).
