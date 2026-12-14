import { describe, expect, it } from 'vitest';
import { GatewayIntentBits, IntentsBitField, Message, MessageManager, Partials } from 'discord.js';
import { clientOptions } from '../../src/core/clientOptions.ts';

describe('clientOptions', () => {
	it("asks for the relay's intents (Message Content among them), Server Members, for member events, and Guild Scheduled Events, for deletions", () => {
		const intents = new IntentsBitField(clientOptions.intents);
		// By bits: toArray() also names GuildExpressions by its old alias.
		expect(
			intents.equals([
				GatewayIntentBits.Guilds,
				GatewayIntentBits.GuildExpressions,
				GatewayIntentBits.GuildMessages,
				GatewayIntentBits.MessageContent,
				GatewayIntentBits.GuildMembers,
				GatewayIntentBits.GuildScheduledEvents,
			]),
		).toBe(true);
	});

	it("gets updates for members, and deletions of scheduled events, it hasn't cached, as partials (decisions 0027 and 0033)", () => {
		expect(clientOptions.partials).toEqual([Partials.GuildMember, Partials.GuildScheduledEvent]);
	});

	it("caches no message, so other servers' chat isn't held in memory", () => {
		const cache = clientOptions.makeCache!(MessageManager as never, Message as never, MessageManager as never);
		cache.set('1', {} as never);
		expect(cache.size).toBe(0);
	});
});
