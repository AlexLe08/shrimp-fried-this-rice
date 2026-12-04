import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApplicationCommandOptionType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import collectionAdminCommand from '../../../src/collections/commands/collectionadmin.ts';
import { DOWNLOAD_TIMEOUT_MS } from '../../../src/collections/admin/itemImport.ts';
import { MAX_IMPORT_BYTES } from '../../../src/collections/catalog.ts';
import {
	addItem,
	createCollection,
	getCollection,
	getCollections,
	getCollectionEntries,
	getItem,
	getItems,
	getMembers,
	getObtainedItemIds,
	importItems,
	isCollectionMember,
	joinCollection,
	leaveCollection,
	markObtained,
	MAX_COLLECTIONS_PER_GUILD,
	MAX_ITEMS_PER_COLLECTION,
	type Collection,
	type GuildItem,
} from '../../../src/collections/storage.ts';
import { __resetForTests } from '../../../src/core/database.ts';
import { DISCORD_MESSAGE_LIMIT, MAX_CHOICE_NAME } from '../../../src/core/discord.ts';
import {
	answerWith,
	createMockButtonClick,
	createMockInteraction,
	replyContent,
	type MockOptionsConfig,
} from '../../mockInteraction.ts';

const NOW = Date.UTC(2026, 11, 4, 12);
const MOD = 'mod1';

beforeEach(() => {
	__resetForTests();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

type Options = Omit<MockOptionsConfig, 'subcommand' | 'subcommandGroup'>;

function interactionFor(route: string, options: Options = {}) {
	const [group, subcommand] = route.includes(' ') ? route.split(' ') : [null, route];
	return createMockInteraction({
		inCachedGuild: true,
		guild: { id: 'g1' },
		user: { id: MOD, username: 'mod' },
		options: { subcommandGroup: group, subcommand: subcommand!, ...options },
	});
}

async function run(route: string, options: Options = {}) {
	const interaction = interactionFor(route, options);
	await collectionAdminCommand.execute(interaction as never);
	return interaction;
}

async function reply(route: string, options: Options = {}) {
	return replyContent(await run(route, options));
}

/** Runs a subcommand that asks first, answering with `button`; the click is returned. */
async function runConfirmed(route: string, options: Options, button: 'confirm' | 'cancel' = 'confirm') {
	const interaction = interactionFor(route, options);
	const click = createMockButtonClick(button, MOD);
	answerWith(interaction, click);
	await collectionAdminCommand.execute(interaction as never);
	return { interaction, click };
}

function updated(click: ReturnType<typeof createMockButtonClick>): string {
	const [[update]] = click.update.mock.calls as [[{ content: string }]];
	return update.content;
}

function collection(name = 'FF14 Mounts', guildId = 'g1'): Collection {
	const result = createCollection(guildId, name, 1);
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function item(of: Collection, name = 'Kirin', category = 'Trials', guildId = 'g1'): GuildItem {
	const result = addItem(guildId, of.id, { name, category });
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

const member = (id = 'u1', bot = false) => ({ users: { member: { id, bot } } });

describe('/collectionadmin', () => {
	it('is guild-only, Manage Server by default, with its subcommands and groups in order', () => {
		const json = collectionAdminCommand.data.toJSON();
		expect(json.default_member_permissions).toBe(PermissionFlagsBits.ManageGuild.toString());
		expect(json.contexts).toEqual([0]);
		expect(
			json.options?.map((option) =>
				option.type === ApplicationCommandOptionType.SubcommandGroup
					? [option.name, (option.options ?? []).map((sub) => sub.name)]
					: option.name,
			),
		).toEqual([
			'create',
			'rename',
			'delete',
			'export',
			['item', ['add', 'edit', 'remove', 'import']],
			['entry', ['add', 'remove']],
			['member', ['remove']],
		]);
	});

	it('refuses outside a server', async () => {
		const interaction = createMockInteraction({ inCachedGuild: false, options: { subcommand: 'create' } });
		await collectionAdminCommand.execute(interaction as never);
		expect(replyContent(interaction)).toContain('only be used in a server');
	});

	it('replies ephemerally, without pinging anyone', async () => {
		const interaction = await run('create', { strings: { name: 'FF14 Mounts' } });
		expect(interaction.reply).toHaveBeenCalledWith(
			expect.objectContaining({ flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }),
		);
	});

	it('answers a route it has no handler for', async () => {
		const interaction = await run('item unknown');
		expect(replyContent(interaction)).toBe('Unknown subcommand.');
		expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.Ephemeral }));
	});

	it('limits every collection option to an autocomplete value', () => {
		type Option = { name: string; max_length?: number; options?: Option[] };
		const all = (options: Option[]): Option[] => options.flatMap((o) => [o, ...all(o.options ?? [])]);
		const collections = all(collectionAdminCommand.data.toJSON().options as Option[]).filter(
			(o) => o.name === 'collection',
		);
		expect(collections.length).toBeGreaterThan(0);
		expect(collections.every((o) => o.max_length === MAX_CHOICE_NAME)).toBe(true);
	});

	describe('create', () => {
		it('creates a collection', async () => {
			expect(await reply('create', { strings: { name: '  FF14   Mounts ' } })).toContain('Created **FF14 Mounts**');
			expect(getCollections('g1').map((c) => c.name)).toEqual(['FF14 Mounts']);
		});

		it('refuses a name of spaces, a duplicate, and one over the limit', async () => {
			expect(await reply('create', { strings: { name: '   ' } })).toContain('needs 1 to 50 characters');
			collection();
			expect(await reply('create', { strings: { name: 'ff14 mounts' } })).toContain(
				'already has a collection named **ff14 mounts**',
			);
			for (let i = 1; i < MAX_COLLECTIONS_PER_GUILD; i++) collection(`C${i}`);
			expect(await reply('create', { strings: { name: 'One more' } })).toContain(
				`already has ${MAX_COLLECTIONS_PER_GUILD} collections`,
			);
			expect(getCollections('g1')).toHaveLength(MAX_COLLECTIONS_PER_GUILD);
		});
	});

	describe('rename', () => {
		it('renames a collection picked by id or typed by name', async () => {
			const c = collection();
			expect(await reply('rename', { strings: { collection: String(c.id), name: 'Mounts' } })).toBe(
				'Renamed **FF14 Mounts** to **Mounts**.',
			);
			expect(await reply('rename', { strings: { collection: 'mounts', name: 'FF14 Mounts' } })).toContain(
				'to **FF14 Mounts**',
			);
		});

		it('refuses an invalid name or one taken', async () => {
			const c = collection();
			collection('Minions');
			expect(await reply('rename', { strings: { collection: String(c.id), name: ' ' } })).toContain('needs 1 to 50');
			expect(await reply('rename', { strings: { collection: String(c.id), name: 'minions' } })).toContain(
				'already has a collection named **minions**',
			);
			expect(getCollection('g1', c.id)?.name).toBe('FF14 Mounts');
		});

		it("says when the collection isn't found, escaping the name typed", async () => {
			collection();
			expect(await reply('rename', { strings: { collection: ' *Minions* ', name: 'x' } })).toBe(
				'This server has no collection named **\\*Minions\\***. Pick one from the list as you type.',
			);
		});

		it('keeps a long name typed, not found, within a reply', async () => {
			collection();
			const escaped = await reply('rename', { strings: { collection: '*'.repeat(100), name: 'x' } });
			expect(escaped).toContain('no collection named');
			expect(escaped.length).toBeLessThanOrEqual(DISCORD_MESSAGE_LIMIT);
			const long = await reply('rename', { strings: { collection: 'a'.repeat(5000), name: 'x' } });
			expect(long).toContain(`**${'a'.repeat(MAX_CHOICE_NAME - 1)}…**`);
			expect(long.length).toBeLessThanOrEqual(DISCORD_MESSAGE_LIMIT);
		});

		it("doesn't reach another server's collection by id", async () => {
			const other = collection('Theirs', 'g2');
			collection();
			expect(await reply('rename', { strings: { collection: String(other.id), name: 'Mine' } })).toContain(
				'no collection named',
			);
			expect(getCollection('g2', other.id)?.name).toBe('Theirs');
		});
	});

	describe('delete', () => {
		it("asks first, naming how many items go, then deletes the collection with everyone's entries", async () => {
			const c = collection();
			const kirin = item(c);
			item(c, 'Ixion');
			markObtained('g1', kirin.id, 'u1', 'u1', 1);

			const { interaction, click } = await runConfirmed('delete', { strings: { collection: String(c.id) } });

			expect(replyContent(interaction)).toBe(
				"Delete **FF14 Mounts** with its 2 items and everyone's entries? This can't be undone.",
			);
			expect(updated(click)).toBe('Deleted **FF14 Mounts**.');
			expect(click.update).toHaveBeenCalledWith(expect.objectContaining({ components: [] }));
			expect(getCollections('g1')).toEqual([]);
			expect(getCollectionEntries(c.id)).toEqual([]);
		});

		it('says 1 item, singular', async () => {
			const c = collection();
			item(c);
			const { interaction } = await runConfirmed('delete', { strings: { collection: String(c.id) } }, 'cancel');
			expect(replyContent(interaction)).toContain('with its 1 item and');
		});

		it('keeps the collection when cancelled', async () => {
			const c = collection();
			const { click } = await runConfirmed('delete', { strings: { collection: String(c.id) } }, 'cancel');
			expect(updated(click)).toContain('nothing changed');
			expect(getCollections('g1')).toHaveLength(1);
		});

		it('says so when the collection went while the moderator was asked', async () => {
			const c = collection();
			const interaction = interactionFor('delete', { strings: { collection: String(c.id) } });
			const click = createMockButtonClick('confirm', MOD);
			interaction.reply.mockImplementation(() => {
				__resetForTests();
				return Promise.resolve({ awaitMessageComponent: vi.fn().mockResolvedValue(click) });
			});
			await collectionAdminCommand.execute(interaction as never);
			expect(updated(click)).toBe('**FF14 Mounts** was already deleted.');
		});

		it('says when the server has no collections, or several and none was picked', async () => {
			expect(await reply('delete', { strings: { collection: '' } })).toContain('no collections yet');
			collection();
			collection('Minions');
			expect(await reply('delete', { strings: { collection: ' ' } })).toContain('several collections');
		});
	});

	describe('item add', () => {
		it('adds an item under a category, or Other', async () => {
			const c = collection();
			expect(
				await reply('item add', { strings: { collection: String(c.id), name: 'Kirin', category: 'Trials' } }),
			).toBe('Added **Kirin** to **FF14 Mounts**, under **Trials**.');
			expect(await reply('item add', { strings: { collection: 'ff14 mounts', name: 'Chocobo' } })).toContain(
				'under **Other**',
			);
			expect(getItems(c.id).map((i) => i.name)).toEqual(['Kirin', 'Chocobo']);
		});

		it('joins a category typed in another case', async () => {
			const c = collection();
			item(c, 'Kirin', 'Extreme Trials');
			expect(
				await reply('item add', { strings: { collection: String(c.id), name: 'Ixion', category: 'extreme trials' } }),
			).toContain('under **Extreme Trials**');
		});

		it('refuses an invalid name, a duplicate, and an item over the limit', async () => {
			const c = collection();
			const options = (name: string) => ({ strings: { collection: String(c.id), name } });
			expect(await reply('item add', options('  '))).toContain('needs 1 to 80 characters');
			item(c);
			expect(await reply('item add', options('kirin'))).toBe('**FF14 Mounts** already has an item named **kirin**.');
			importItems(
				'g1',
				c.id,
				Array.from({ length: MAX_ITEMS_PER_COLLECTION - 1 }, (_, i) => ({ name: `Item ${i}`, category: '' })),
			);
			expect(await reply('item add', options('Ixion'))).toContain(`already has ${MAX_ITEMS_PER_COLLECTION} items`);
		});

		it("says when the collection isn't found", async () => {
			expect(await reply('item add', { strings: { collection: 'Nope', name: 'Kirin' } })).toContain(
				'no collection named **Nope**',
			);
		});
	});

	describe('item edit', () => {
		it('asks for something to change', async () => {
			const c = collection();
			const kirin = item(c);
			expect(await reply('item edit', { strings: { item: String(kirin.id) } })).toBe(
				'Nothing to change: give a `name` or a `category`.',
			);
		});

		it("renames an item, keeping everyone's entries", async () => {
			const c = collection();
			const kirin = item(c);
			markObtained('g1', kirin.id, 'u1', 'u1', 1);
			expect(await reply('item edit', { strings: { item: String(kirin.id), name: 'Kirin (Extreme)' } })).toBe(
				'Updated **Kirin (Extreme)** (FF14 Mounts): renamed from **Kirin**.',
			);
			expect(getObtainedItemIds(c.id, 'u1')).toEqual(new Set([kirin.id]));
		});

		it('moves an item to another category, by its typed name', async () => {
			const c = collection();
			item(c);
			expect(await reply('item edit', { strings: { item: 'kirin', category: 'Mounts' } })).toBe(
				'Updated **Kirin** (FF14 Mounts): moved from **Trials** to **Mounts**.',
			);
		});

		it('names both changes together', async () => {
			const c = collection();
			const kirin = item(c);
			expect(
				await reply('item edit', { strings: { item: String(kirin.id), name: 'Kirin II', category: 'Other' } }),
			).toBe('Updated **Kirin II** (FF14 Mounts): renamed from **Kirin**; moved from **Trials** to **Other**.');
		});

		it('says when nothing changed', async () => {
			const c = collection();
			const kirin = item(c);
			expect(await reply('item edit', { strings: { item: String(kirin.id), category: 'Trials' } })).toBe(
				'**Kirin** (FF14 Mounts) already has that name and category.',
			);
		});

		it('refuses an invalid name, or one another item has', async () => {
			const c = collection();
			const kirin = item(c);
			item(c, 'Ixion');
			expect(await reply('item edit', { strings: { item: String(kirin.id), name: ' ' } })).toContain(
				'needs 1 to 80 characters',
			);
			expect(await reply('item edit', { strings: { item: String(kirin.id), name: 'ixion' } })).toBe(
				'**FF14 Mounts** already has an item named **ixion**.',
			);
		});

		it("says when the item isn't found, or several collections have one of that name", async () => {
			const mounts = collection();
			const minions = collection('Minions');
			item(mounts);
			item(minions);
			expect(await reply('item edit', { strings: { item: 'Ixion', name: 'x' } })).toBe(
				'No item named **Ixion** in this server. Pick one from the list as you type.',
			);
			expect(await reply('item edit', { strings: { item: 'kirin', name: 'x' } })).toBe(
				'Several collections have an item named **kirin** (**FF14 Mounts**, **Minions**): pick the one you mean from the list as you type.',
			);
		});
	});

	describe('item remove', () => {
		it("asks first, then removes the item with everyone's entry for it", async () => {
			const c = collection();
			const kirin = item(c);
			markObtained('g1', kirin.id, 'u1', 'u1', 1);
			const { interaction, click } = await runConfirmed('item remove', { strings: { item: String(kirin.id) } });
			expect(replyContent(interaction)).toBe(
				"Remove **Kirin** (FF14 Mounts) with everyone's entry for it? This can't be undone.",
			);
			expect(updated(click)).toBe('Removed **Kirin** (FF14 Mounts).');
			expect(getItem('g1', kirin.id)).toBeUndefined();
			expect(getCollectionEntries(c.id)).toEqual([]);
		});

		it('keeps it when cancelled', async () => {
			const kirin = item(collection());
			await runConfirmed('item remove', { strings: { item: String(kirin.id) } }, 'cancel');
			expect(getItem('g1', kirin.id)).toBeDefined();
		});

		it('says so when the item went while the moderator was asked', async () => {
			const kirin = item(collection());
			const interaction = interactionFor('item remove', { strings: { item: String(kirin.id) } });
			const click = createMockButtonClick('confirm', MOD);
			interaction.reply.mockImplementation(() => {
				__resetForTests();
				return Promise.resolve({ awaitMessageComponent: vi.fn().mockResolvedValue(click) });
			});
			await collectionAdminCommand.execute(interaction as never);
			expect(updated(click)).toBe('**Kirin** (FF14 Mounts) was already removed.');
		});

		it("says when the item isn't found", async () => {
			expect(await reply('item remove', { strings: { item: 'Kirin' } })).toContain('No item named **Kirin**');
		});
	});

	describe('item import', () => {
		const CSV_URL = 'https://cdn.discordapp.com/attachments/1/2/mounts.csv?ex=abc&hm=secret';

		function file(overrides: Record<string, unknown> = {}) {
			return { file: { name: 'mounts.csv', size: 100, url: CSV_URL, ...overrides } };
		}

		function stubDownload(body: ConstructorParameters<typeof Response>[0], init?: ResponseInit) {
			const fetchMock = vi.fn().mockResolvedValue(new Response(body, init));
			vi.stubGlobal('fetch', fetchMock);
			return fetchMock;
		}

		async function runImport(c: Collection, attachment = file()) {
			const interaction = await run('item import', {
				strings: { collection: String(c.id) },
				attachments: attachment,
			});
			const [[edit]] = interaction.editReply.mock.calls as [[{ content: string }]];
			return { interaction, content: edit.content };
		}

		it('downloads the file after deferring, ephemerally, and adds its items', async () => {
			const c = collection();
			const fetchMock = stubDownload('\uFEFFName,Category\r\nKirin,Trials\r\nChocobo,\r\n');

			const { interaction, content } = await runImport(c);

			expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
			expect(fetchMock).toHaveBeenCalledWith(CSV_URL, { signal: expect.any(AbortSignal) });
			expect(content).toBe('Added 2 items to **FF14 Mounts**.');
			expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ allowedMentions: { parse: [] } }));
			expect(getItems(c.id).map((i) => [i.name, i.category])).toEqual([
				['Kirin', 'Trials'],
				['Chocobo', 'Other'],
			]);
		});

		it('gives up on a download after 10 s', async () => {
			const timeout = vi.spyOn(AbortSignal, 'timeout');
			stubDownload('Kirin');
			await runImport(collection());
			expect(timeout).toHaveBeenCalledWith(DOWNLOAD_TIMEOUT_MS);
			expect(DOWNLOAD_TIMEOUT_MS).toBe(10_000);
		});

		it('reports items already there, over the limit, and invalid rows by line', async () => {
			const c = collection();
			importItems(
				'g1',
				c.id,
				Array.from({ length: MAX_ITEMS_PER_COLLECTION - 2 }, (_, i) => ({ name: `Item ${i}`, category: '' })),
			);
			const rows = ['name,category', 'Item 0', 'Kirin', 'Ixion', 'Chocobo', 'Kirin, the Holy,Trials'];
			for (let i = 0; i < 6; i++) rows.push(',x');
			stubDownload(rows.join('\n'));

			const { content } = await runImport(c);

			expect(content).toBe(
				[
					'Added 2 items to **FF14 Mounts**.',
					'1 item already there, or repeated in the file, left as they were.',
					`1 item left out: a collection holds at most ${MAX_ITEMS_PER_COLLECTION}.`,
					'7 rows left out for an empty or too long name or category, or a third column (put a name with a comma in double quotes): lines 6, 7, 8, 9, 10 and 2 more.',
				].join('\n'),
			);
		});

		it('names a single invalid row in the singular', async () => {
			stubDownload('Kirin\n,x');
			const { content } = await runImport(collection());
			expect(content).toContain('1 row left out');
			expect(content).toContain(': line 2.');
		});

		it('says when the file has no items', async () => {
			stubDownload('name,category\n\n,\n');
			const { content } = await runImport(collection());
			expect(content).toBe('The file has no items: put one per row, as `name,category`.');
		});

		it('takes a .txt file, in any case', async () => {
			stubDownload('Kirin');
			const { content } = await runImport(collection(), file({ name: 'MOUNTS.TXT' }));
			expect(content).toBe('Added 1 item to **FF14 Mounts**.');
		});

		it('refuses another kind of file, or one over the size limit, before downloading', async () => {
			const fetchMock = stubDownload('Kirin');
			const c = collection();
			const options = (overrides: Record<string, unknown>) => ({
				strings: { collection: String(c.id) },
				attachments: file(overrides),
			});
			expect(await reply('item import', options({ name: 'mounts.xlsx' }))).toContain('Send a `.csv` file');
			expect(await reply('item import', options({ size: MAX_IMPORT_BYTES + 1 }))).toBe(
				'The file is over 256 KiB, the most an import takes. Split it in two.',
			);
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it("refuses a download larger than Discord said, or that isn't UTF-8", async () => {
			stubDownload('x'.repeat(MAX_IMPORT_BYTES + 1));
			expect((await runImport(collection())).content).toContain('over 256 KiB');

			__resetForTests();
			stubDownload(new Uint8Array([0x4b, 0xe9, 0x0a]));
			expect((await runImport(collection())).content).toContain("isn't UTF-8 text");
			expect(getItems(collection('Other').id)).toEqual([]);
		});

		it("says a failed download plainly, logging it without the link's query string", async () => {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			vi.stubGlobal(
				'fetch',
				vi.fn().mockRejectedValue(Object.assign(new TypeError('fetch failed'), { cause: new Error('ECONNRESET') })),
			);

			const { content } = await runImport(collection());

			expect(content).toBe("I couldn't download the file from Discord. Try again in a minute.");
			expect(error).toHaveBeenCalledWith(
				'Collection import: downloading https://cdn.discordapp.com/attachments/1/2/mounts.csv failed:',
				'TypeError: fetch failed (Error: ECONNRESET)',
			);
			expect(JSON.stringify(error.mock.calls)).not.toContain('secret');
		});

		it('takes an answer other than 2xx as a failed download', async () => {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			stubDownload('gone', { status: 404 });
			const { content } = await runImport(collection());
			expect(content).toContain("couldn't download");
			expect(error).toHaveBeenCalledWith(expect.any(String), 'Error: HTTP 404');
		});

		it("logs a link it can't parse as such", async () => {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			vi.stubGlobal('fetch', vi.fn().mockRejectedValue('refused'));
			await runImport(collection(), file({ url: 'not a url' }));
			expect(error).toHaveBeenCalledWith('Collection import: downloading (unparsable URL) failed:', 'refused');
		});

		it('says so when the collection went during the download', async () => {
			const c = collection();
			vi.stubGlobal(
				'fetch',
				vi.fn().mockImplementation(() => {
					__resetForTests();
					return Promise.resolve(new Response('Kirin'));
				}),
			);
			const { content } = await runImport(c);
			expect(content).toBe('**FF14 Mounts** was deleted meanwhile.');
		});

		it("says when the collection isn't found, without downloading", async () => {
			const fetchMock = stubDownload('Kirin');
			const interaction = await run('item import', { strings: { collection: 'Nope' }, attachments: file() });
			expect(replyContent(interaction)).toContain('no collection named');
			expect(interaction.deferReply).not.toHaveBeenCalled();
			expect(fetchMock).not.toHaveBeenCalled();
		});
	});

	describe('entry add and remove', () => {
		it('marks an item obtained for a member, recording the moderator, then not obtained', async () => {
			const c = collection();
			const kirin = item(c);
			const options = { ...member('u1'), strings: { item: String(kirin.id) } };

			expect(await reply('entry add', options)).toBe('Marked **Kirin** (FF14 Mounts) as obtained for <@u1>.');
			expect(getCollectionEntries(c.id)).toEqual([
				{ item_id: kirin.id, user_id: 'u1', obtained_at: NOW, updated_by: MOD },
			]);
			expect(await reply('entry add', options)).toBe('<@u1> already has **Kirin** (FF14 Mounts).');

			expect(await reply('entry remove', options)).toBe('Marked **Kirin** (FF14 Mounts) as not obtained for <@u1>.');
			expect(getCollectionEntries(c.id)).toEqual([]);
			expect(await reply('entry remove', options)).toBe("<@u1> already didn't have **Kirin** (FF14 Mounts).");
			expect(isCollectionMember(c.id, 'u1')).toBe(true);
		});

		it('refuses a bot', async () => {
			const kirin = item(collection());
			for (const route of ['entry add', 'entry remove']) {
				expect(await reply(route, { ...member('b1', true), strings: { item: String(kirin.id) } })).toBe(
					"<@b1> is a bot: bots don't take part in collections.",
				);
			}
			expect(getCollectionEntries(kirin.collection_id)).toEqual([]);
		});

		it("says when the item isn't found", async () => {
			for (const route of ['entry add', 'entry remove']) {
				expect(await reply(route, { ...member(), strings: { item: 'Kirin' } })).toContain('No item named');
			}
		});

		it('names the member without pinging them', async () => {
			const kirin = item(collection());
			const interaction = await run('entry add', { ...member(), strings: { item: String(kirin.id) } });
			expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ allowedMentions: { parse: [] } }));
		});
	});

	describe('member remove', () => {
		it('asks first, counting their entries, then takes the member out of the only collection', async () => {
			const c = collection();
			const kirin = item(c);
			item(c, 'Ixion');
			markObtained('g1', kirin.id, 'u1', 'u1', 1);
			markObtained('g1', kirin.id, 'u2', 'u2', 1);

			const { interaction, click } = await runConfirmed('member remove', member('u1'));

			expect(replyContent(interaction)).toBe(
				"Take <@u1> out of **FF14 Mounts**, with their entries (1 item obtained)? This can't be undone.",
			);
			expect(updated(click)).toBe('Took <@u1> out of **FF14 Mounts**.');
			expect(click.update).toHaveBeenCalledWith(expect.objectContaining({ allowedMentions: { parse: [] } }));
			expect(getMembers(c.id).map((m) => m.user_id)).toEqual(['u2']);
			expect(getObtainedItemIds(c.id, 'u1')).toEqual(new Set());
		});

		it('takes the collection given when there are several', async () => {
			const mounts = collection();
			const minions = collection('Minions');
			markObtained('g1', item(mounts).id, 'u1', 'u1', 1);
			markObtained('g1', item(minions).id, 'u1', 'u1', 1);

			const { click } = await runConfirmed('member remove', { ...member('u1'), strings: { collection: 'Minions' } });

			expect(updated(click)).toBe('Took <@u1> out of **Minions**.');
			expect(isCollectionMember(mounts.id, 'u1')).toBe(true);
			expect(isCollectionMember(minions.id, 'u1')).toBe(false);
		});

		it('asks which collection when there are several', async () => {
			collection();
			collection('Minions');
			expect(await reply('member remove', member('u1'))).toContain('several collections');
		});

		it("says when they aren't in it, without asking", async () => {
			collection();
			const interaction = await run('member remove', member('u1'));
			expect(replyContent(interaction)).toBe("<@u1> isn't in **FF14 Mounts**.");
		});

		it('keeps them when cancelled', async () => {
			const c = collection();
			markObtained('g1', item(c).id, 'u1', 'u1', 1);
			await runConfirmed('member remove', member('u1'), 'cancel');
			expect(isCollectionMember(c.id, 'u1')).toBe(true);
		});

		function confirmedAfter(change: () => void) {
			const interaction = interactionFor('member remove', member('u1'));
			const click = createMockButtonClick('confirm', MOD);
			interaction.reply.mockImplementation(() => {
				change();
				return Promise.resolve({ awaitMessageComponent: vi.fn().mockResolvedValue(click) });
			});
			return { interaction, click };
		}

		it('says so when they were taken out while the moderator was asked', async () => {
			const c = collection();
			markObtained('g1', item(c).id, 'u1', 'u1', 1);
			const { interaction, click } = confirmedAfter(() => leaveCollection('g1', c.id, 'u1'));
			await collectionAdminCommand.execute(interaction as never);
			expect(updated(click)).toBe('<@u1> was already out of **FF14 Mounts**.');
		});

		it('says so when the collection went while the moderator was asked', async () => {
			const c = collection();
			markObtained('g1', item(c).id, 'u1', 'u1', 1);
			const { interaction, click } = confirmedAfter(() => __resetForTests());
			await collectionAdminCommand.execute(interaction as never);
			expect(updated(click)).toBe('**FF14 Mounts** was deleted meanwhile.');
		});
	});

	describe('autocomplete', () => {
		function autocompleteFor(
			focusedName: string,
			focused: string,
			route: string,
			strings: Record<string, string> = {},
		) {
			const [group, subcommand] = route.split(' ');
			return createMockInteraction({
				inCachedGuild: true,
				guild: { id: 'g1' },
				isAutocomplete: true,
				focusedName,
				focused,
				options: { subcommandGroup: group ?? null, subcommand: subcommand!, strings },
			});
		}

		async function choices(...args: Parameters<typeof autocompleteFor>) {
			const interaction = autocompleteFor(...args);
			await collectionAdminCommand.autocomplete(interaction as never);
			const [[answered]] = interaction.respond.mock.calls as [[{ name: string; value: string }[]]];
			return answered;
		}

		it('offers nothing outside a server', async () => {
			const interaction = createMockInteraction({ inCachedGuild: false, isAutocomplete: true });
			await collectionAdminCommand.autocomplete(interaction as never);
			expect(interaction.respond).toHaveBeenCalledWith([]);
		});

		it("offers the server's collections", async () => {
			const c = collection();
			collection('Other server', 'g2');
			expect(await choices('collection', 'ff', 'item add')).toEqual([{ name: 'FF14 Mounts', value: String(c.id) }]);
		});

		it('offers every item in the server', async () => {
			const c = collection();
			const kirin = item(c);
			expect(await choices('item', 'ki', 'entry add')).toEqual([{ name: 'Kirin', value: String(kirin.id) }]);
		});

		it("offers the categories of item add's collection", async () => {
			const mounts = collection();
			const minions = collection('Minions');
			item(mounts, 'Kirin', 'Trials');
			item(minions, 'Wind-up Kirin', 'Events');
			expect(await choices('category', '', 'item add', { collection: String(minions.id) })).toEqual([
				{ name: 'Events', value: 'Events' },
			]);
		});

		it("offers the categories of the edited item's collection", async () => {
			const mounts = collection();
			const minions = collection('Minions');
			const kirin = item(mounts, 'Kirin', 'Trials');
			item(minions, 'Wind-up Kirin', 'Events');
			expect(await choices('category', 't', 'item edit', { item: String(kirin.id) })).toEqual([
				{ name: 'Trials', value: 'Trials' },
			]);
		});

		it("offers no categories for an edited item that isn't found yet", async () => {
			item(collection());
			expect(await choices('category', '', 'item edit')).toEqual([]);
		});

		it('offers nothing for an option it has no choices for', async () => {
			expect(await choices('name', 'x', 'create')).toEqual([]);
		});
	});
});

describe('/collectionadmin export', () => {
	function exportAs(members: Record<string, string>, options: Options = {}) {
		return createMockInteraction({
			inCachedGuild: true,
			guild: {
				id: 'g1',
				members: { cache: new Map(Object.entries(members).map(([id, displayName]) => [id, { displayName }])) },
			},
			user: { id: MOD, username: 'mod' },
			options: { subcommandGroup: null, subcommand: 'export', ...options },
		});
	}

	function sent(interaction: ReturnType<typeof createMockInteraction>) {
		const [[options]] = interaction.reply.mock.calls as [
			[{ content: string; files: { attachment: Buffer; name: string }[]; flags: number; allowedMentions: unknown }],
		];
		const [file] = options.files;
		return { ...options, file: file!, text: file!.attachment.toString('utf8') };
	}

	it('sends the collection as a CSV file, ephemerally, with a byte order mark and its name as the file name', async () => {
		const mounts = collection();
		const kirin = item(mounts, 'Kirin');
		item(mounts, 'Ixion', 'Hunts');
		markObtained('g1', kirin.id, 'u1', 'u1', 1);
		const interaction = exportAs({ u1: 'Alex' });

		await collectionAdminCommand.execute(interaction as never);

		const reply = sent(interaction);
		expect(reply.flags).toBe(MessageFlags.Ephemeral);
		expect(reply.allowedMentions).toEqual({ parse: [] });
		expect(reply.file.name).toBe('ff14-mounts.csv');
		expect(reply.text).toBe('\uFEFFMember,Member ID,Obtained,Kirin,Ixion\r\nAlex,u1,1,x,\r\n');
		expect(reply.content).toBe('**FF14 Mounts**, 1 member.');
	});

	it('leaves the name of a member the bot hasn’t seen empty, and says how many', async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		joinCollection('g1', mounts.id, 'u1', 1);
		joinCollection('g1', mounts.id, 'u2', 2);
		joinCollection('g1', mounts.id, 'u3', 3);
		const interaction = exportAs({ u1: 'Alex' });

		await collectionAdminCommand.execute(interaction as never);

		const reply = sent(interaction);
		expect(reply.text.split('\r\n').slice(1, 4)).toEqual(['Alex,u1,0,', ',u2,0,', ',u3,0,']);
		expect(reply.content).toBe(
			"**FF14 Mounts**, 3 members. 2 aren't known to the bot right now (not seen since it restarted, or no longer in the server), so have only an ID.",
		);
	});

	it('says so when one member has only an ID', async () => {
		const mounts = collection();
		markObtained('g1', item(mounts, 'Kirin').id, 'u9', 'u9', 1);
		const interaction = exportAs({});
		await collectionAdminCommand.execute(interaction as never);
		expect(sent(interaction).content).toBe(
			"**FF14 Mounts**, 1 member. 1 isn't known to the bot right now (not seen since it restarted, or no longer in the server), so has only an ID.",
		);
	});

	it('picks the collection by the option, and answers when none is found', async () => {
		collection();
		const minions = collection('Minions');
		item(minions, 'Wind-up');
		const picked = exportAs({}, { strings: { collection: String(minions.id) } });
		await collectionAdminCommand.execute(picked as never);
		expect(sent(picked).file.name).toBe('minions.csv');

		const unpicked = exportAs({});
		await collectionAdminCommand.execute(unpicked as never);
		expect(replyContent(unpicked)).toContain('several collections');
	});
});
