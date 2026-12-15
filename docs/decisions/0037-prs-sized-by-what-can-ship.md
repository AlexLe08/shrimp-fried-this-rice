# 0037: PRs sized by what can ship, and threat models and limits in every record

Status: Proposed · 2026-12-15

## Context

[Decision 0001](0001-workflow-from-wol-character-panel.md) adopted
"small PRs squash-merged", and AGENTS.md says "Keep PRs small, one
change each; a large change is a series of them". Neither says how
small, or along which line to cut.

From 2026-12-07 to 12-14, 59 of the owner's PRs merged here. Their
median was 567 changed lines; 20 were over 1,000 and 12 fell between
200 and 400. The plans split most features in two or three "each small
enough to proofread" (`docs/plans/ffxiv-page.md`, the F1, C2b, C3, C4
and C5 splits; B8c to B8g in `minecraft-ff14-features.md`), mostly by
layer: the bot's side, then the page's side. The halves stayed large and merged
close together:

| Bot's side | Page's side | Changed lines, docs included (each) | Merged apart |
| --- | --- | --- | --- |
| #153 | #154 | 1,020 / 872 | 1 h 8 min |
| #158 | #160 | 615 / 994 | 12 min |
| #161 | #162 | 567 / 720 | 8 h 55 min |
| #163 | #164 | 338 / 504 | 1 h 58 min |
| #202 | #203 | 1,311 / 1,082 | 33 min |
| #204 | #205 | 1,169 / 391 | 10 min |
| #206 | #207 | 1,228 / 274 | 2 h 28 min |

Splitting by layer gave two large PRs and two deploy approvals where
one change was meant, and the bot's side shipped routes nothing called
until its page merged. The owner had already asked for fewer PRs where
sensible (B6f, 2026-12-07, done in one PR).

The same week's records covered authorization (0025), the bot giving
roles (0028), member data (0027, 0029) and outside input (0031, 0032)
without a threat model; 0034 to 0036 added them afterwards and turned
up a real gap (switching an automation on could skip the role check)
and a missing size cap (fixed in #215). Only 0026, 0031 and 0032 of
0024 to 0032 said when to revisit them. The template asked for neither.

quick-start-repo proposes the same habits for every project (its
decision 0006, in quick-start-repo#5, not merged yet).

## Decision

A PR is one behaviour that can be seen working once it deploys, at
most about 600 changed lines of production code (tests, docs, fixtures
and lockfiles not counted), cut by behaviour
(its bot side and page together) rather than by layer. A record for a
security-relevant change carries a Threat model before or with its
first code PR, and every new record names its limits and a Revisit when
line. The reviewer checks all three and names deep-read candidates.

**Why:** As part of an ongoing feedback loop I set for myself with assistance from Claude, this proposal is the result of evaluating my workweek and striving to improve myself as a senior engineer by helping enforce senior habits I may be missing from my workflow. This repo ran into a noticeable issue of an unclarified metric where AGENTS.md says "Keep PRs small, one change each; a large change is a series of them." Agents review long diffs well, and counting tests and docs line changes would penalises well-tested work when the criteria flags solely off length. The threat models also found the automation switch-on gap and the uncapped feed size after agent reviews had passed both. Another issue specifically with this repo at this time is that PR halves that only ship together end up costing two deploy approvals for one change, due to the split between dashboard and bot that was set up.

## Consequences

- Plans cut features thinner: one route and its section, one button
  and what it does. Some behaviours will still pass 600 lines of code
  (a migration with its storage); the plan says why, and the reviewer
  marks the PR for the owner's deep read.
- Counting code only, measured on the 43 PRs from 2026-12-08 to 12-14
  that changed code (#153 left out, as the local clone can't measure
  it): code was 47% of changed lines, tests 45% and Markdown 8%; a
  median PR changed 411 lines of code, 307 of tests and 47 of docs, and
  40 of the 43 changed 600 lines of code or fewer. A total that counts
  tests would make a well-tested PR look bigger than a thinly tested
  one, and docs are too small a share to move the count either way.
- The cap is for the owner's review and each deploy, not the reviewer
  agent's: agents read long diffs, but this week's agent reviews passed
  the automation switch-on gap and the uncapped feed size that the
  threat models found (0035, 0036), and each merge is a production
  deploy the owner approves and may have to roll back.
- Fewer PRs that only ship together, so fewer deploy approvals per
  change, and each merged PR leaves the bot and the site agreeing.
- A layer split stays possible when the first part is useful alone,
  such as a migration another PR needs; the plan says so.
- The reviewer reports size, a missing Threat model and missing limits
  as findings, which can slow a PR the plan didn't size.
- The line count is a guide, not a check: nothing in CI enforces it.
- When this record is accepted, 0001's status becomes superseded in
  part by 0037 (how small a PR is, and where to cut one), with its
  index row; 0001's "more deploy approvals" no longer follows.
- Revisit when: a week's PRs still run mostly over 600 lines of code,
  tests or docs grow out of proportion to the code they cover, thin
  slices leave the page and the bot out of step in production, or the
  owner adopts different numbers in quick-start-repo's habit 4.
