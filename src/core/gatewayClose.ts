import { GatewayCloseCodes, GatewayIntentBits, IntentsBitField, type BitFieldResolvable } from 'discord.js';

const PRIVILEGED_INTENTS: readonly [bit: GatewayIntentBits, portalName: string][] = [
	[GatewayIntentBits.GuildMembers, 'Server Members Intent'],
	[GatewayIntentBits.MessageContent, 'Message Content Intent'],
	[GatewayIntentBits.GuildPresences, 'Presence Intent'],
];

/**
 * The log line for a gateway connection Discord won't let reconnect, which
 * discord.js reports as shardDisconnect without failing login(): naming the
 * Developer Portal switches for a refused privileged intent (close code 4014,
 * decision 0027), the close code otherwise.
 */
export function describeUnrecoverableClose(
	code: number,
	intents: BitFieldResolvable<keyof typeof GatewayIntentBits, number>,
): string {
	const stays = 'The bot stays stopped: restarting would be refused the same way.';
	if (code === GatewayCloseCodes.DisallowedIntents) {
		const asked = new IntentsBitField(intents);
		const switches = PRIVILEGED_INTENTS.filter(([bit]) => asked.has(bit)).map(([, name]) => name);
		return (
			`Discord refused a privileged intent (close code ${code}). Switch on ${switches.join(' and ')} ` +
			`for this application: Developer Portal → the application → Bot → Privileged Gateway Intents. ${stays}`
		);
	}
	const name = (GatewayCloseCodes as Record<number, string | undefined>)[code] ?? 'unknown';
	return `The Discord gateway closed for good (close code ${code}, ${name}). ${stays}`;
}

/** What the gateway handling needs of the client: discord.js's Client fits it. */
export interface GatewayEvents {
	on(event: 'shardDisconnect', listener: (event: { code: number }, shardId: number) => void): unknown;
}

/**
 * A connection Discord won't let reconnect (a refused intent, an invalid
 * shard or API version) arrives as shardDisconnect. On the first login it then also rejects
 * login(), a few microtasks later: the shard's `error` rejects the
 * `once('ready')` it waits on (@discordjs/ws 1.2.3). After a login, only
 * shardDisconnect comes. Either way the bot logs why and shuts down cleanly,
 * `stop` exiting 0 so systemd's Restart=on-failure doesn't log in every 5 s
 * against Discord's daily limit on session starts, refused each time; any
 * other failed login exits 1, for systemd to retry (Discord down, the network).
 */
export function handleGatewayFailures(
	client: GatewayEvents,
	options: {
		intents: BitFieldResolvable<keyof typeof GatewayIntentBits, number>;
		stop: (reason: string) => void;
		exit: (status: number) => void;
	},
): { onLoginFailure: (error: unknown) => void } {
	let refused = false;
	client.on('shardDisconnect', ({ code }) => {
		refused = true;
		console.error(describeUnrecoverableClose(code, options.intents));
		options.stop(`gateway close ${code}`);
	});
	return {
		onLoginFailure(error) {
			// The stop under way exits 0 once the database is closed.
			if (refused) return;
			console.error('Login failed:', error);
			options.exit(1);
		},
	};
}
