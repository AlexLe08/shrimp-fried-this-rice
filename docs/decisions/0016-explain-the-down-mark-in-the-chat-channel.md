# 0016: The bot explains the ⛔ once per outage in the chat channel, and tries again 10 minutes after a refused one

Status: Accepted · 2026-12-03; superseded in part by [0017](0017-bridge-managers-configure-the-down-mark.md) (the time between two posts is each bridge's setting) and by [0018](0018-mark-chat-while-rcon-fails-or-the-helper-is-away.md) (chat is marked and explained too while RCON fails with the server up, or while the helper is away)

## Context

[0015](0015-helper-reports-server-state-to-the-bot.md) has the bot react
⛔ to a message posted in a bridge's chat channel while its helper has
reported the server down, and chose a reaction **rather than** a reply,
so nothing is posted in the channel. It also says a bridge whose
reaction Discord refuses with Missing Permissions isn't marked again
"until its channels change or the bot restarts". Both were built in
#117.

Nothing in the chat channel says what the ⛔ means. The owner asked on
2026-12-03 what members are told there when chat stops reaching the
game. What exists:

- A clean stop: the helper's stop post has a second line, "Messages sent
  here won't reach the game until it's back.", while two-way chat is on.
  Not when the bridge's managers switched the stop post off (#109).
- A crash (no stop line), RCON or `server.properties` failing, a
  regenerated config: alerts in the **alerts** channel only, nothing in
  the chat channel.
- The helper not connected: nothing; the bot holds chat 30 s, then drops
  it. 0015 marks nothing then, as it happens for seconds on every deploy.

The options weighed for explaining the ⛔:

- **(A)** The helper's stop line mentions it. Clean stops only, and only
  once each host updates `mcbridge`.
- **(B)** The bot posts once per outage, when it first marks a message.
  Covers a crash and a stop post switched off, needs no helper update,
  and posts only when someone writes.
- **(C)** The bot posts as soon as it hears the server is down: on every
  restart, repeating the stop post, whether anyone writes or not.
- **(D)** Also when no helper is connected: needs a threshold so deploys
  don't post, and the bot can't say why the helper is away.

And for a refused reaction: until a restart (0015), which means a
manager who grants Add Reactions waits for the next deploy; a lapse
after a set time; or checking the bot's cached permissions before each
reaction.

The owner chose B and a 10-minute lapse on 2026-12-03.

## Decision

The first time in an outage that the bot reacts ⛔ to a message on a
bridge (Discord accepted the reaction), it also posts once in the chat
channel, through the bridge's chat webhook under the server's name as
the relay's announcement does (0006): that the server is down, that
messages posted there won't reach the game until it's back, and that
until then they get a ⛔. An outage lasts until the helper next reports
the server up; an unknown state in between (the helper reconnecting)
doesn't start a new one.

A bridge whose reaction Discord refuses with Missing Permissions or
Missing Access isn't marked for 10 minutes, or until its chat channel
changes, then is tried again with one message, rather than until the bot
restarts.

**Why:**

It is important that a message is sent directly to explain this behavior in the event of any new server members interacting in the channel. By sending the reaction first and then the message it immediately explains the behavior then and there without needing to scroll up.

## Consequences

- This supersedes in part 0015: a post in the channel joins the
  reaction, once per outage, and a refused bridge is retried after 10
  minutes. When this record is accepted, 0015's status line and the
  index say so.
- One message in the chat channel per outage, and only when someone
  posts while the server is down; at most one per bridge every 10
  minutes, so a server in a crash loop, which starts an outage at each
  crash, isn't explained at each (from review). A bot restart forgets which outages
  were explained, so one may be explained again once.
- The post goes through the bridge's own webhook, with its token: no
  new permission, and it shows under the server's name. A webhook
  Discord says is gone (10015) isn't posted to until regenerating
  replaces it, as for the announcement; any other failure is logged
  without the token and tried again at a mark at least 10 minutes later,
  as the announcement waits, so a webhook refusing every post isn't
  asked at each mark.
- A clean stop with the stop post on says it twice: the stop post's
  second line, then the bot's post if someone writes. Accepted: the
  bot's also says what the ⛔ means, and the helper's line stays for
  older bots.
- Still nothing in the chat channel while no helper is connected, or
  while RCON fails with the server up: the bot doesn't know chat is
  dropped then (0015 unchanged).
- At most one refused reaction per bridge every 10 minutes, far inside
  Discord's 10,000 per 10 minutes, and logged each time, so a bridge
  left without Add Reactions logs at most 6 an hour while members post
  during an outage. Granting the permission brings the ⛔ back within 10
  minutes, without a restart; the settings page says so.
