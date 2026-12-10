import { Events, type Role } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { forgetRole, pauseAutomationsUsingRole } from '../storage.ts';

// An automation naming the role pauses, shown on its page, rather than
// running without it; who held it is forgotten. One deleted while the bot was
// down is the runner's to meet when a step needs it.
export default {
	name: Events.GuildRoleDelete,
	execute(role: Role) {
		pauseAutomationsUsingRole(role.guild.id, role.id, `the role ${role.name} was deleted`);
		forgetRole(role.guild.id, role.id);
	},
} satisfies Event<Events.GuildRoleDelete>;
