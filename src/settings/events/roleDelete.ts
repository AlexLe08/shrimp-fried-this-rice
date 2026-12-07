import { Events, type Role } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { removeServerRole } from '../storage.ts';

// Brought by the Guilds intent. One deleted while the bot was down stays in
// the settings: no member can hold it, so it grants nothing.
export default {
	name: Events.GuildRoleDelete,
	execute(role: Role) {
		removeServerRole(role.id);
	},
} satisfies Event<Events.GuildRoleDelete>;
