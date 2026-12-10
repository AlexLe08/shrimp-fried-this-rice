# 0027: The bot requests the Server Members intent, with members as partials

Status: Accepted · 2026-12-10

## Context

The bot requests `Guilds`, `GuildExpressions`, `GuildMessages` and the
privileged `MessageContent` (`src/core/clientOptions.ts`; the last two
for the Minecraft relay,
[decision 0006](0006-discord-to-minecraft-chat.md)). It isn't told when
a member joins, leaves or changes roles: the dashboard asks Discord for
a member rather than trusting its cache, keeping the answer 30 s, and
fresh for any change
([decision 0012](0012-dashboard-checks-server-access-itself.md)), and
`settings/tiers.ts` says so ("the bot isn't told of role changes").

The automations planned in
[`plans/role-automations.md`](../plans/role-automations.md) (the role
check-in, Track E's E2, and join roles first;
[decision 0028](0028-automations-as-a-typed-json-spec.md)) trigger on a
member joining, passing rules screening, and gaining or losing a role.
Those arrive as `GUILD_MEMBER_ADD`, `GUILD_MEMBER_UPDATE` and
`GUILD_MEMBER_REMOVE`, which Discord sends only to an app with the
privileged **Server Members Intent** (`GuildMembers`; update and remove
verified 2026-11-20 in Track E,
[Discord: Gateway Events](https://docs.discord.com/developers/events/gateway-events);
add, listed under the same intent there, to be confirmed in R1).
The same intent is needed to list all of a server's members, which the
automations' catch-up after a restart does.

discord.js has a member's old roles only if it had the member cached.
Without `Partials.GuildMember`, an update for an uncached member emits
`guildMemberAvailable` instead of `guildMemberUpdate` (checked in the
installed discord.js 14.27.0, `src/client/actions/GuildMemberUpdate.js`,
2026-11-20).

Discord refuses the login of an app that asks for a privileged intent
not switched on in the Developer Portal (close code 4014), which on the
VM would leave the bot restarting in a loop after the deploy. The owner
switched it on for both the production and the local-dev applications
on 2026-12-10.

## Decision

The bot requests `GuildMembers` and enables `Partials.GuildMember`, so
member joins, updates and departures reach it, for members it hasn't
cached too. Features read a member's current state from the event,
never the old one discord.js may not have.

**Why:** Member events are necessary as part of the scope. There's no way to know when someone joins or picks a role without it, and the features I want (the check-in, join roles) need exactly that. A second privileged intent is fine at the bot's size.

## Consequences

- Member events can drive features (automations first), and a server's
  full member list can be fetched.
- Both applications need the switch before a change requesting it
  deploys; a new application (another developer's) needs it too. R1
  adds it to the README's Local Setup and `ORACLE_CLOUD_DEPLOYMENT.md`,
  beside Message Content, and turns Discord's refusal (close code 4014,
  disallowed intents) into a log line naming the switch, rather than a
  bare error.
- It's a second privileged intent. Like Message Content, it's a switch
  while the bot is small; a bot that grows past Discord's verification
  threshold needs Discord's approval for each privileged intent, with a
  reason for each.
- discord.js caches the members it hears about, so memory grows with
  the members of the bot's servers (a few servers, up to about 2000
  members each, the owner, 2026-12-05: small). If that ever matters,
  `makeCache` can limit the member cache, as it does messages.
- The dashboard still fetches members fresh where it checks access
  (decision 0012): the events tell the bot a role changed, not that its
  cache is right at the moment a request arrives. `tiers.ts`'s comment
  is reworded when the intent lands. The events can narrow 0012's 30 s
  window, though: a member update drops that member's cached access
  answer, so a demoted moderator loses the dashboard at once (a later
  PR, in the roadmap's Later).
- Handlers get partial old members and must not compare old and new
  roles; the automations keep their own record of who holds each
  watched role (decision 0028).
