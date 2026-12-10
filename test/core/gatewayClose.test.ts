import { describe, expect, it } from 'vitest';
import { GatewayIntentBits } from 'discord.js';
import { describeUnrecoverableClose } from '../../src/core/gatewayClose.ts';
import { clientOptions } from '../../src/core/clientOptions.ts';

describe('describeUnrecoverableClose', () => {
	it("names the bot's privileged intents to switch on when Discord refuses one", () => {
		const line = describeUnrecoverableClose(4014, clientOptions.intents);

		expect(line).toContain('close code 4014');
		expect(line).toContain('Switch on Server Members Intent and Message Content Intent');
		expect(line).toContain('Developer Portal → the application → Bot → Privileged Gateway Intents');
		expect(line).toContain('stays stopped');
	});

	it('names only the privileged intents asked for', () => {
		const line = describeUnrecoverableClose(4014, [GatewayIntentBits.Guilds, GatewayIntentBits.MessageContent]);

		expect(line).toContain('Switch on Message Content Intent for this application');
		expect(line).not.toContain('Server Members');
	});

	it("names another close code Discord won't let reconnect", () => {
		expect(describeUnrecoverableClose(4013, clientOptions.intents)).toBe(
			'The Discord gateway closed for good (close code 4013, InvalidIntents). ' +
				'The bot stays stopped: restarting would be refused the same way.',
		);
	});

	it("doesn't fail on a code it doesn't know", () => {
		expect(describeUnrecoverableClose(4999, clientOptions.intents)).toContain('close code 4999, unknown');
	});
});
