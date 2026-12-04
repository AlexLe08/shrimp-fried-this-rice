# 0015: The helper reports its server's state to the bot, which shows it and marks chat sent while the server is down

Status: Accepted · 2026-12-02; superseded in part by [0016](0016-explain-the-down-mark-in-the-chat-channel.md) (the ⛔ explained once per outage in the chat channel; a refused bridge tried again after 10 minutes), by [0017](0017-bridge-managers-configure-the-down-mark.md) (each bridge's managers choose whether it reacts, and with which emoji) and by [0018](0018-mark-chat-while-rcon-fails-or-the-helper-is-away.md) (chat is marked too while RCON fails with the server up, or while the helper is away)

## Context

[0005](0005-minecraft-bridge-webhook-helper.md) has `mcbridge` post its
server's events (start, stop, joins, leaves) to Discord itself, through
webhooks, and says in its Consequences that the bot knows nothing of the
server's state: a feature that needs it would use a Server List Ping or a
bot-side endpoint, "and revisit this record". [0006](0006-discord-to-minecraft-chat.md)
later gave a paired helper a sealed connection to the bot for two-way
chat, and the plan's "A-later" list foresaw "the helper reporting events
to the bot" over it. Besides `!link` codes (`POST /minecraft/link`), the
bot hears of one event: each player's login (`POST /minecraft/joined`,
so a linked player's picture can be chosen, 0007). It never learns that
the server went up or down, or who left.

Two things follow from that today:

- The dashboard's Minecraft page lists a server's bridges, but not whether
  the server is up or who's on it.
- 0006 drops chat posted in Discord while the Minecraft server is down
  (the helper has nowhere to put it), and says so only in the stop post's
  second line ("Messages sent here won't reach the game until it's
  back."). Someone who didn't see that line gets no sign, and #109 (open
  when this was written) would let a bridge turn the stop post off.

The owner chose, on 2026-12-02, to have the helper report its server's
state, shown in the dashboard, and to have the bot mark a message posted
while the server is down by reacting to it rather than replying. The
options weighed:

- **What the bot does with the state.** (A) show it on the dashboard's
  Minecraft page; (B) a `/minecraft status` command; (C) mark chat that
  won't reach the game. The owner chose A and C. B, and the plan's Server
  List Ping idea, stay open.
- **How the mark looks.** A reaction (⛔) on each such message: quiet,
  per message, but it needs a permission bridges weren't asked for. Or a
  reply, at most one per cooldown: no new permission, but a message in
  the channel each time. The owner chose the reaction.
- **What the helper sends.** Each event as it happens, or the whole state
  each time. A whole state (up or down, and the players on) can't drift
  from a lost report: the next one corrects it.
- **When to mark.** Only while the server is reported down, or also
  while no helper is connected. The second would mark chat in the
  seconds after every deploy, before the helper reconnects, which the
  bot holds and delivers today (0006's 30 s hold, 0010's 2 minutes), so
  only a reported down is marked.

Discord's docs (checked 2026-12-02): Create Reaction needs Read Message
History always, and Add Reactions when nobody has reacted with that emoji
yet, which for the bot's mark is almost always. Pairing checks Read
Message History on the chat channel already (0010's catch-up), but not
Add Reactions. Requests refused with 401, 403 or 429 count toward
Discord's invalid-request limit, 10,000 per 10 minutes, past which the
bot's address is temporarily cut off from the API (Rate Limits).

## Decision

A paired helper sends the bot its server's whole state, whether it's up
and which players are on, on each change and after each connect, over a
sealed route beside the others. The bot keeps it in memory only, per
bridge, as unknown until the first report and again once the helper's
session lapses. The dashboard's Minecraft page shows it. When a member
posts in a bridge's chat channel while its helper has reported the
server down, the bot reacts ⛔ to the message. Holding and relaying chat
don't change.

**Why:**

Server owners and members will likely benefit from being able to see the server's state via Discord automatically. Using reaction emojis in response helps users know messages aren't going across at a glance compared to replies. For a bot on a few servers this is acceptable though this may need a revisit if it ever becomes larger in scale.

## Consequences

- This revisits 0005 as its Consequences asked: the bot now learns the
  server's state from the helper. Posting stays the helper's, through
  webhooks. It adds to 0006's sign for dropped chat (the stop post) a
  mark on each message dropped. When this record is accepted, 0005's
  and 0006's status lines say "superseded in part by 0015", and so does
  the index.
- The server's state and the names of the players on it reach the VM,
  in memory only, like chat under 0006: never in `bot.db` or the logs,
  and gone on a restart until the helper reports again (it does after
  connecting, so seconds after a deploy). Shown only to those who can
  manage the server's bridges (0013), like the page it's on.
- After a deploy, nothing is marked until the helper reports, and chat
  is held and caught up as under 0006 and 0010. A lapsed session makes
  the state unknown, which marks nothing either: the bot marks only what
  it knows won't arrive.
- An old helper sends no state: its server shows as unknown and nothing
  is marked for it. The helper is updated by each host's owner, not by
  the deploy.
- A crash logs no stop line. The helper reports the server down when it
  sees a crash report; a crash without one leaves the state, players
  included, as before the crash until the server next starts, and chat
  meanwhile is dropped by the helper unmarked, as today.
- Pairing asks for Add Reactions on the chat channel too. Bridges paired
  before it may lack it: the first reaction refused with Missing
  Permissions is logged, and the bot stops reacting on that bridge until
  its channels change or the bot restarts, so a long outage doesn't
  spend the invalid-request limit. The bridge's page says what to grant.
- A reaction per message while the server is down is a request per
  message to Discord. Fine for a few servers (the bot isn't published
  widely). discord.js waits out a rate limit, so on a busy channel marks
  would lag, queued in memory; reactions still queued at shutdown are
  dropped.
- `/minecraft status`, or a Server List Ping without a helper, can be
  built on this state later without changing the helper again.
