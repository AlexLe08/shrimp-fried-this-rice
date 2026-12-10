import { Events, type Client } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { catchUpAutomations } from '../discordMembers.ts';

// Once per process, as the bridges catch up (minecraft/events/ready.ts): the
// gateway doesn't replay member events missed while the bot was down.
export default {
	name: Events.ClientReady,
	once: true,
	execute(client: Client<true>) {
		return catchUpAutomations(client);
	},
} satisfies Event<Events.ClientReady>;
