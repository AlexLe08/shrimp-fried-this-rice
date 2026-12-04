import { Events, type Guild } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { deleteGuildCollections } from '../storage.ts';

// discord.js emits this only when the bot leaves a server or the server is
// deleted; one lost to an outage is GuildUnavailable instead
// (client/actions/GuildDelete.js, 14.27), so an outage doesn't wipe its
// collections. Members' entries are about the server's members, and go with
// the bot's place in it.
export default {
	name: Events.GuildDelete,
	execute(guild: Guild) {
		deleteGuildCollections(guild.id);
	},
} satisfies Event<Events.GuildDelete>;
