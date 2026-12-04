import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ApplicationCommandOptionType } from 'discord.js';
import collectionAdminCommand from '../../../src/collections/commands/collectionadmin.ts';

// /collectionadmin registers its subcommands from a hand-written list, so a
// new file left out of it would never reach Discord (as for /recruit's).
describe('/collectionadmin subcommands', () => {
	const folder = path.resolve(import.meta.dirname, '../../../src/collections/admin');
	const files = readdirSync(folder).filter((file) => file.endsWith('.ts') && file !== 'helpers.ts');

	it('registers every handler in src/collections/admin, in its group', async () => {
		const registered = (collectionAdminCommand.data.toJSON().options ?? []).flatMap((option) =>
			option.type === ApplicationCommandOptionType.SubcommandGroup
				? (option.options ?? []).map((sub) => `${option.name} ${sub.name}`)
				: [option.name],
		);
		const routes = await Promise.all(
			files.map(async (file) => {
				const module = (await import(pathToFileURL(path.join(folder, file)).href)) as {
					default: { group?: string; name: string };
				};
				const { group, name } = module.default;
				return group ? `${group} ${name}` : name;
			}),
		);

		expect(routes.length).toBeGreaterThan(0);
		expect([...registered].sort()).toEqual([...routes].sort());
	});
});
