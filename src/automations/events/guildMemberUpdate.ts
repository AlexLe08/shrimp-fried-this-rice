import { Events, type GuildMember, type PartialGuildMember } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { memberState } from '../discordMembers.ts';
import { memberUpdated } from '../memberEvents.ts';

// The old member is partial for one the bot hadn't cached (Partials.GuildMember,
// decision 0027), so only the new one is read: its roles against the record.
export default {
	name: Events.GuildMemberUpdate,
	execute(_old: GuildMember | PartialGuildMember, member: GuildMember) {
		memberUpdated(memberState(member), Date.now());
	},
} satisfies Event<Events.GuildMemberUpdate>;
