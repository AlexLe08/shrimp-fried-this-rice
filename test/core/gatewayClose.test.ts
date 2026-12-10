import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayIntentBits } from 'discord.js';
import { describeUnrecoverableClose, handleGatewayFailures } from '../../src/core/gatewayClose.ts';
import { clientOptions } from '../../src/core/clientOptions.ts';

function setUp() {
	const client = new EventEmitter();
	const stop = vi.fn();
	const exit = vi.fn();
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	const { onLoginFailure } = handleGatewayFailures(client, { intents: clientOptions.intents, stop, exit });
	return { client, stop, exit, error, onLoginFailure };
}

describe('handleGatewayFailures', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('stops cleanly, and leaves the exit to that stop, when Discord refuses the first login for good', () => {
		const { client, stop, exit, error, onLoginFailure } = setUp();

		// The order @discordjs/ws gives a 4014 on the first login: the close,
		// then login() rejecting.
		client.emit('shardDisconnect', { code: 4014 }, 0);
		onLoginFailure(new Error('Used disallowed intents'));

		expect(stop).toHaveBeenCalledExactlyOnceWith('gateway close 4014');
		expect(exit).not.toHaveBeenCalled();
		expect(error).toHaveBeenCalledOnce();
		expect(error.mock.calls[0]?.[0]).toContain('Switch on Server Members Intent');
	});

	it('stops cleanly when Discord refuses after the bot has logged in', () => {
		const { client, stop, exit } = setUp();

		client.emit('shardDisconnect', { code: 4014 }, 0);

		expect(stop).toHaveBeenCalledExactlyOnceWith('gateway close 4014');
		expect(exit).not.toHaveBeenCalled();
	});

	it('exits 1 on any other failed login, for systemd to retry', () => {
		const { stop, exit, error, onLoginFailure } = setUp();
		const failure = new Error('getaddrinfo ENOTFOUND discord.com');

		onLoginFailure(failure);

		expect(exit).toHaveBeenCalledExactlyOnceWith(1);
		expect(stop).not.toHaveBeenCalled();
		expect(error).toHaveBeenCalledWith('Login failed:', failure);
	});
});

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
