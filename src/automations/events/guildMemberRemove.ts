import { Events, type GuildMember, type PartialGuildMember } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { memberLeft } from '../memberEvents.ts';

// Partial for a member the bot hadn't cached; its server and id are enough.
export default {
	name: Events.GuildMemberRemove,
	execute(member: GuildMember | PartialGuildMember) {
		memberLeft(member.guild.id, member.id);
	},
} satisfies Event<Events.GuildMemberRemove>;
