import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Events } from 'discord.js';
import type { Event } from '../../src/core/types/event.ts';
import { findAreaModules, loadCommands } from '../../src/core/loadCommands.ts';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');

function relativeToSrc(fileUrls: string[]): string[] {
	return fileUrls.map((fileUrl) => path.relative(srcDir, fileURLToPath(fileUrl)).split(path.sep).join('/'));
}

describe('findAreaModules', () => {
	// index.ts has no test of its own, so this is what pins the events it listens to.
	it('finds every event module in an area events folder', () => {
		expect(relativeToSrc(findAreaModules('events'))).toEqual([
			'automations/events/guildDelete.ts',
			'automations/events/guildMemberAdd.ts',
			'automations/events/guildMemberRemove.ts',
			'automations/events/guildMemberUpdate.ts',
			'automations/events/ready.ts',
			'automations/events/roleDelete.ts',
			'collections/events/guildDelete.ts',
			'core/events/interactionCreate.ts',
			'core/events/ready.ts',
			'ffxiv/events/guildDelete.ts',
			'ffxiv/events/guildScheduledEventDelete.ts',
			'ffxiv/events/interactionCreate.ts',
			'minecraft/events/guildDelete.ts',
			'minecraft/events/messageCreate.ts',
			'minecraft/events/ready.ts',
			'reminders/events/guildDelete.ts',
			'settings/events/guildDelete.ts',
			'settings/events/roleDelete.ts',
		]);
	});

	// index.ts adds a listener per file, so an event several areas handle runs
	// every handler: each must be found, not one in place of another.
	it('finds an event handled in several areas once per area', async () => {
		const names = await Promise.all(
			findAreaModules('events').map(async (fileUrl) => ((await import(fileUrl)) as { default: Event }).default.name),
		);
		expect(names.filter((name) => name === Events.GuildDelete)).toHaveLength(6);
	});

	it('finds every command module in an area commands folder', () => {
		expect(relativeToSrc(findAreaModules('commands'))).toEqual([
			'collections/commands/collection.ts',
			'collections/commands/collectionadmin.ts',
			'ffxiv/commands/recruit.ts',
			'minecraft/commands/minecraft.ts',
			'reminders/commands/reminder.ts',
			'reminders/commands/remindme.ts',
		]);
	});
});

describe('loadCommands', () => {
	it('loads each command module', async () => {
		const commands = await loadCommands();

		expect(commands.map((command) => command.data.name)).toEqual([
			'collection',
			'collectionadmin',
			'recruit',
			'minecraft',
			'reminder',
			'remindme',
		]);
	});
});
