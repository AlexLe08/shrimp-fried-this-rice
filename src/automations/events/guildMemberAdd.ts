import { Events, type GuildMember } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { memberState } from '../discordMembers.ts';
import { memberJoined } from '../memberEvents.ts';

// Brought by the Server Members intent (decision 0027).
export default {
	name: Events.GuildMemberAdd,
	execute(member: GuildMember) {
		memberJoined(memberState(member), Date.now());
	},
} satisfies Event<Events.GuildMemberAdd>;
