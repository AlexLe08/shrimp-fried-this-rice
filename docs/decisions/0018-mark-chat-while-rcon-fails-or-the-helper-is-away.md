# 0018: The bot marks chat that can't reach the game while RCON fails with the server up, or while the helper is away

Status: Accepted · 2026-12-03

## Context

[0015](0015-helper-reports-server-state-to-the-bot.md) has the bot react
to a message posted in a bridge's chat channel while its helper has
reported the server down, [0016](0016-explain-the-down-mark-in-the-chat-channel.md)
has it explain that once per outage in the channel, and
[0017](0017-bridge-managers-configure-the-down-mark.md) lets each
bridge's managers choose the reaction, its emoji, the post and the time
between two posts. All three mark only a server reported down. 0016's
Consequences name the two cases where chat is still lost without a word
in the chat channel, as the bot doesn't know it then:

- **RCON failing with the server up.** The helper puts chat into the game
  over RCON (0006). It switches two-way chat off at the server's start
  when it can't be used: RCON disabled or without a password in
  `server.properties`, a password too easy to guess, `server.properties`
  unreadable or malformed, and later when the server refuses the
  password. It keeps trying when RCON doesn't answer, and alerts after 2
  minutes. In each case it alerts in the **alerts** channel, which
  members may not see, and drops chat from Discord. The bot hears none
  of it.
- **The helper not connected.** The bot holds chat 30 s for the helper's
  next poll (0006), then drops it. A session lapses 60 s after the
  helper's last poll ended. 0015 chose not to mark this, as it happens
  for seconds after every deploy, and the catch-up after a restart
  (0010) delivers what was posted then. A helper that can't reach the
  bot tries again after at most 60 s.

The owner chose, on 2026-12-03, among:

- **RCON:** (A) mark for the faults that keep chat off until the server
  restarts, at once, and for RCON not answering after 2 minutes (the
  alert's threshold), until it connects again; (B) the first kind only;
  (C) leave it to the alerts channel. The owner chose A.
- **Helper away:** (A) mark when no session is live and the bot started
  at least 2 minutes ago, so a deploy marks nothing; (B) the same with 5
  minutes; (C) keep 0015's choice. The owner chose A.
- **The post:** its own line per reason, without the fault's details,
  which stay in the alerts channel; or one line for every reason. The
  owner chose a line per reason.
- **Settings:** 0017's four settings cover every reason; or a switch per
  reason, with a migration. The owner chose the same settings.

## Decision

Chat posted in a bridge's chat channel is marked, with the bridge's
reaction and its once-per-outage post as 0016 and 0017 have them, when it
can't reach the game for any of three reasons:

- the helper has reported the server down (0015);
- the helper has reported that chat can't go in although the server is
  up: two-way chat switched off by a fault at the server's start or a
  refused password, at once, or RCON not answering for 2 minutes, until
  it connects again. The helper sends it with its server's state;
- the helper is away: no session is live, and the bot started at least
  2 minutes ago.

Each reason has its own line in the post, which never gives the fault's
details. An outage is one reason's stretch: a new reason starts a new
one, which the bridge's time between two posts still spaces out.

**Why:**

For ease of troubleshooting among owners and myself, the last thing we want to allow is silent fails without informing it somewhere.

## Consequences

- This supersedes in part 0015, which marked a reported down only, and
  marked nothing while no helper is connected, and 0016, whose
  Consequences left both cases silent. When this record is accepted,
  their status lines and the index say so.
- No new setting and no migration: a bridge's managers turn the new
  marks on or off with the old ones (0017), and the settings page says
  what they cover.
- The helper-away mark needs nothing from the helper, so it works with
  every version. The RCON mark needs a helper that reports it: an older
  one sends no such field, which reads as unknown and marks nothing, as
  today.
- A bridge whose helper is gone for good (its host shut down, or never
  set up again after regenerating) marks every message posted there, and
  posts once, then once more after each restart of the bot. Its managers
  can turn the marks off, or remove the bridge.
- The mark is right to within the 30 s hold, both ways. A helper away
  for under a minute (restarted, or its connection dropped) isn't
  marked, as its session hasn't lapsed: chat posted then is held 30 s,
  as before, and lost unmarked if the helper isn't back by then. A
  message marked just before the helper comes back is still held, and
  reaches the game if it reconnects within 30 s. Not holding chat for a
  bridge whose helper is away would make the mark exact, at the cost of
  those messages.
- A bot restart starts the 2 minutes again, so a helper already away
  before the deploy is marked again only after them. Chat posted in
  them is lost unmarked, as before this record.
- A server down whose helper then goes away is two outages: the second
  is posted once the bridge's gap has passed since the first. The bot
  keeps the last outage explained for each reason, so the helper coming
  back to report the same outage down doesn't explain it a third time.
- Regenerating a bridge ends its helper's session; the absence counts
  from then, so it's explained though one was before.
- A crash without a crash report leaves the helper thinking the server
  is up, so it shows as RCON not answering: marked after 2 minutes, with
  the RCON line, which says nothing of the server being up for that
  reason (from review).
- The post can't say why the helper is away or what RCON's fault is; the
  alerts channel and the helper's log still say the latter to the
  server's owner.
