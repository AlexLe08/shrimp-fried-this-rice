# 0017: A bridge's managers choose its down mark: the reaction, its emoji, the post, and how often

Status: Accepted · 2026-12-03

## Context

[0015](0015-helper-reports-server-state-to-the-bot.md) has the bot react
⛔ to chat posted in a bridge's chat channel while its helper has
reported the server down, and
[0016](0016-explain-the-down-mark-in-the-chat-channel.md) has it say so
once per outage in the channel, at most once every 10 minutes per
bridge. Both are fixed for every bridge.

The owner asked on 2026-12-03 for a bridge's managers to choose: the
reaction on or off, and the post on or off, so a server can keep one
without the other, and the 10 minutes. Asked which other values of the
Minecraft work could be theirs to set, the owner chose the reaction's
emoji too.

The values weighed:

- **Theirs to set** (each about what their own members see in their own
  channel): the reaction on or off; the post on or off; the time between
  two posts; the emoji.
- **Kept fixed**, as they guard the bot for every server rather than one
  server's taste:
  - the 10 minutes after a refused reaction or a failed post (0016).
    Refused requests count toward Discord's invalid-request limit for
    the bot's address, so one server setting it low could cut every
    server off.
  - the relay's 5 messages a second, the 30 s hold, and the catch-up's 20
    messages and 5 minutes (0006, 0010).
  - link codes' 10 minutes and the limits on asking for them (0007).
- **Kept as it is:** the relay's opt-in announcement (0006). It's how
  members learn their messages leave Discord, so no chat is relayed
  before it; the owner confirmed it's not among these.
- **Left for later:** the post's own wording.

## Decision

Each bridge has four settings, on its settings page in the dashboard
for those who manage its bridges (0013), saved with its other settings:

- **React to chat posted while the server is down**, on by default.
- **The reaction's emoji**, ⛔ by default: one standard emoji (Unicode's
  RGI set), not a server's own, which the bot may not be able to use.
- **Say in the channel that the server is down**, on by default. With
  the reaction on, it's posted after the outage's first reaction Discord
  took, and names the emoji; with it off, at the outage's first message,
  without the reaction's sentence.
- **The fewest minutes between two of those posts**, 10 by default,
  from 1 to 1440.

The defaults are what 0015 and 0016 do, so a bridge nobody changes
behaves as before.

**Why:**

Customizable options where possible allow server owners freedom to decide. The options that are fixed were decided to stay fixed as they have much further outreach to affect other servers as well, or may easily allow a server owner and possibly members to abuse them in unintended ways that could affect the bot's own standing. Options may be revisited at a later time if there is some demand for certain parameters to be customizable.

## Consequences

- This supersedes in part 0015, whose ⛔ was on for every bridge, and
  0016, whose 10 minutes between two posts become the bridge's own
  setting. 0016's 10 minutes after a refused reaction or a failed post
  stay fixed. 0015's and 0016's status lines, and the index, say so.
- Four columns on `minecraft_bridges`, added by a migration with these
  defaults, so a bridge already paired keeps what it did.
- A bridge with reactions off needs no Add Reactions, and its settings
  page doesn't ask for it; pairing still asks, as reactions are on until
  someone turns them off.
- Bridges sharing a chat channel that chose different emoji each add
  theirs, one request each.
- A gap of 1 minute lets a server in a crash loop be explained once a
  minute while members post: the managers' choice for their own channel.
- An emoji that passes the check but that Discord refuses as unknown
  (10014: its list can lag Unicode's) is remembered until the bot
  restarts: ⛔ stands in for it, it's logged once, and the bridge's
  settings page asks for another (from review). Without that, every
  message during an outage would be refused it, and no outage explained.
- The emoji isn't needed while the bridge doesn't react; an empty one
  saves ⛔. A shortened gap applies at once: the bot keeps when it last
  posted, not when it may next.
