import { Events, type Guild } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { deleteGuildNews } from '../lodestone/storage.ts';
import { deleteGuildRecruits } from '../recruit/storage.ts';

// Only when the bot leaves a server or it's deleted, not on an outage
// (GuildUnavailable; see collections/events/guildDelete.ts). Trial members
// name the server's members and their characters, so they go with the bot's
// place in it, as do its Lodestone subscriptions and the events it made there.
export default {
	name: Events.GuildDelete,
	execute(guild: Guild) {
		deleteGuildRecruits(guild.id);
		deleteGuildNews(guild.id);
	},
} satisfies Event<Events.GuildDelete>;
