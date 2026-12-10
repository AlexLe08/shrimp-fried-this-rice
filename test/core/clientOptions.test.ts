import { describe, expect, it } from 'vitest';
import { GatewayIntentBits, IntentsBitField, Message, MessageManager, Partials } from 'discord.js';
import { clientOptions } from '../../src/core/clientOptions.ts';

describe('clientOptions', () => {
	it("asks for the relay's intents (Message Content among them) and Server Members, for member events", () => {
		const intents = new IntentsBitField(clientOptions.intents);
		// By bits: toArray() also names GuildExpressions by its old alias.
		expect(
			intents.equals([
				GatewayIntentBits.Guilds,
				GatewayIntentBits.GuildExpressions,
				GatewayIntentBits.GuildMessages,
				GatewayIntentBits.MessageContent,
				GatewayIntentBits.GuildMembers,
			]),
		).toBe(true);
	});

	it("gets updates for members it hasn't cached, as partials (decision 0027)", () => {
		expect(clientOptions.partials).toEqual([Partials.GuildMember]);
	});

	it("caches no message, so other servers' chat isn't held in memory", () => {
		const cache = clientOptions.makeCache!(MessageManager as never, Message as never, MessageManager as never);
		cache.set('1', {} as never);
		expect(cache.size).toBe(0);
	});
});
