import { Events, type GuildScheduledEvent, type PartialGuildScheduledEvent } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { dismissDeletedNewsEvent } from '../lodestone/storage.ts';

// Brought by the Guild Scheduled Events intent (decision 0033): an event the
// bot made from a Lodestone post, deleted in Discord, is marked dismissed at
// once, whoever deleted it. A maintenance one is then never made again (C3),
// and an `auto` one counts as removed on the FFXIV page (C5b) without waiting
// for a member to press its post's buttons. Any other event isn't the bot's:
// no row matches it. One deleted while the bot was down is found when a
// button or a follow-up next touches it, as before. A deletion after the
// event ended isn't counted: Discord may tidy away a finished event, which
// is no member removing it (not seen live; a guard, in case).
export default {
	name: Events.GuildScheduledEventDelete,
	execute(event: GuildScheduledEvent | PartialGuildScheduledEvent) {
		dismissDeletedNewsEvent(event.guildId, event.id, Date.now());
	},
} satisfies Event<Events.GuildScheduledEventDelete>;
