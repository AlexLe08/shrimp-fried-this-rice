# 0015: The helper reports its server's state to the bot, which shows it and marks chat that won't reach the game

Status: Accepted · 2026-12-02

## Context

[0005](0005-minecraft-bridge-webhook-helper.md) has `mcbridge` post its
server's events (start, stop, joins, leaves) to Discord itself, through
webhooks. [0006](0006-discord-to-minecraft-chat.md) later gave a paired
helper a sealed connection to the bot for two-way chat, and the plan's
"A-later" list foresaw "the helper reporting events to the bot" over it.
The bot learns of one event only: a player's login (`POST
/minecraft/joined`, for linked players' pictures, decision 0007). It
never learns that the server went up or down, or who left, so it can't
say any of it.

Two things follow from that today:

- The dashboard's Minecraft page lists a server's bridges, but not whether
  the server is up or who's on it.
- 0006 drops chat posted in Discord while the Minecraft server is down
  (the helper has nowhere to put it), and says so only in the stop post's
  second line ("Messages sent here won't reach the game until it's
  back."). Someone who didn't see that line gets no sign; and since #109
  a bridge can turn the stop post off. Chat is dropped the same way while
  no helper is connected (0006's 30 s hold aside).

The owner chose, on 2026-12-02, to have the helper report its server's
state, shown in the dashboard, and to have the bot mark a message posted
while it won't reach the game, by reacting to it rather than replying
(the owner's call, the same day). The options weighed:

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

Discord's docs (Create Reaction, checked 2026-12-02): reacting needs Read
Message History always, and Add Reactions when nobody has reacted with
that emoji yet, which for the bot's mark is always. Pairing checks Read
Message History on the chat channel already (decision 0010's catch-up),
but not Add Reactions.

## Decision

A paired helper sends the bot its server's whole state, whether it's up
and which players are on, on each change and after each connect, over a
sealed route beside the others. The bot keeps it in memory only, per
bridge, as unknown until the first report and again once the helper's
session lapses. The dashboard's Minecraft page shows it. When a member
posts in a bridge's chat channel while the server is known to be down,
or no helper is connected, the bot reacts ⛔ to the message instead of
holding it.

**Why:** TODO(Alex)

## Consequences

- The server's state and the names of the players on it reach the VM,
  in memory only, like chat under 0006: never in `bot.db` or the logs,
  and gone on a restart until the helper reports again (it does after
  connecting, so seconds after a deploy). Shown only to those who can
  manage the server's bridges (0013), like the page it's on.
- An old helper sends no state: its server shows as unknown, and the bot
  marks nothing for it except while no helper is connected. The helper
  is updated by each host's owner, not by the deploy.
- The bot never marks a message while it doesn't know: an unknown state
  with a helper connected relays as before. A crash logs no stop, so
  after one the state says up until the helper's start scan or next
  report; chat meanwhile is dropped by the helper as before, unmarked.
- Pairing asks for Add Reactions on the chat channel too. Bridges paired
  before it may lack it: the reaction then fails with Missing
  Permissions, which the bot logs once per bridge and goes on, and the
  bridge's page says what to grant.
- A reaction per message while the server is down is a request per
  message to Discord. Fine for a few servers (the bot isn't published
  widely); a busy channel during a long outage could meet Discord's rate
  limit, which discord.js waits out, so marks would lag, not fail.
- `/minecraft status`, or a Server List Ping without a helper, can be
  built on this state later without changing the helper again.
