import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import collectionCommand from '../../../src/collections/commands/collection.ts';

// /collection registers its subcommands from a hand-written list, so a new
// file left out of it would never reach Discord (as for /recruit's).
describe('/collection subcommands', () => {
	const folder = path.resolve(import.meta.dirname, '../../../src/collections/member');
	const files = readdirSync(folder).filter((file) => file.endsWith('.ts') && file !== 'helpers.ts');

	it('registers every handler in src/collections/member', async () => {
		const registered = (collectionCommand.data.toJSON().options ?? []).map((option) => option.name);
		const names = await Promise.all(
			files.map(async (file) => {
				const module = (await import(pathToFileURL(path.join(folder, file)).href)) as { default: { name: string } };
				return module.default.name;
			}),
		);

		expect(names.length).toBeGreaterThan(0);
		expect([...registered].sort()).toEqual([...names].sort());
	});
});
