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
