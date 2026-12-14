import { Events, type GuildScheduledEvent, type PartialGuildScheduledEvent } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { dismissNewsEvent } from '../lodestone/storage.ts';

// Brought by the Guild Scheduled Events intent (decision 0033): an event the
// bot made from a Lodestone post, deleted in Discord, is marked dismissed at
// once, whoever deleted it. A maintenance one is then never made again (C3),
// and an `auto` one counts as removed on the FFXIV page (C5b) without waiting
// for a member to press its post's buttons. Any other event isn't the bot's:
// no row matches it. One deleted while the bot was down is found when a
// button or a follow-up next touches it, as before.
export default {
	name: Events.GuildScheduledEventDelete,
	execute(event: GuildScheduledEvent | PartialGuildScheduledEvent) {
		dismissNewsEvent(event.guildId, event.id);
	},
} satisfies Event<Events.GuildScheduledEventDelete>;
