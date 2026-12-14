import { GatewayIntentBits, Options, Partials, type ClientOptions } from 'discord.js';

// GuildExpressions keeps each server's emoji current after startup, so an
// emoji added since then isn't warned about as one the bot can't use.
// GuildMessages and MessageContent let it read bridges' chat channels for the
// Minecraft relay (decision 0006). GuildMembers tells it of members joining,
// changing roles and leaving, for automations (decision 0027); the
// GuildMember partial lets an update for a member it hasn't cached arrive as
// guildMemberUpdate rather than guildMemberAvailable, its old state partial.
// It also makes guild.members.me a partial member, with no roles, rather than
// null when the bot's own member isn't cached, which doesn't happen: Discord
// sends it with every server, and the member cache isn't limited.
// Message Content and Server Members are privileged: an app without them
// switched on in the Developer Portal is refused at login (gatewayClose.ts).
// GuildScheduledEvents, not privileged, tells it of an event deleted in
// Discord, so one the bot made from a Lodestone post is marked at once
// (decision 0033); the partial brings a deletion for an event discord.js
// hasn't cached, which the deletion's payload, the whole event, describes.
//
// No message is cached: by default discord.js keeps the last 200 of every
// channel, which with these intents would hold recent chat from every server
// in memory, though the relay promises to read only bridges' channels and
// keep nothing. Nothing reads that cache; the status embed fetches by id.
export const clientOptions: ClientOptions = {
	intents: [
		GatewayIntentBits.Guilds,
		GatewayIntentBits.GuildExpressions,
		GatewayIntentBits.GuildMessages,
		GatewayIntentBits.MessageContent,
		GatewayIntentBits.GuildMembers,
		GatewayIntentBits.GuildScheduledEvents,
	],
	partials: [Partials.GuildMember, Partials.GuildScheduledEvent],
	makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 0 }),
};
