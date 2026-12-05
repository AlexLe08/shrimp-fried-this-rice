import { Events, type Role } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { removeUsernameRole } from '../storage.ts';

// Brought by the Guilds intent the bot already has. One deleted while the
// bot was down stays on the list: no member can hold it, so it grants
// nothing, and the owner's page leaves out what the server no longer has.
export default {
	name: Events.GuildRoleDelete,
	execute(role: Role) {
		removeUsernameRole(role.id);
	},
} satisfies Event<Events.GuildRoleDelete>;
