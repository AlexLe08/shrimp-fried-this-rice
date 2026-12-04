import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ApplicationCommandOptionType, MessageFlags, type APIEmbed } from 'discord.js';
import collectionCommand from '../../../src/collections/commands/collection.ts';
import {
	addItem,
	createCollection,
	deleteCollection,
	getObtainedItemIds,
	isCollectionMember,
	joinCollection,
	leaveCollection,
	markObtained,
	MAX_CATEGORY_LENGTH,
	type Collection,
	type GuildItem,
} from '../../../src/collections/storage.ts';
import { __resetForTests } from '../../../src/core/database.ts';
import {
	answerWith,
	createMockButtonClick,
	createMockInteraction,
	replyContent,
	type MockOptionsConfig,
} from '../../mockInteraction.ts';

const NOW = Date.UTC(2026, 11, 4, 12);
const GUILD = { id: 'g1' };
const ME = { id: 'u1', username: 'alex', displayName: 'Alex' };

beforeEach(() => {
	__resetForTests();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

afterEach(() => {
	vi.useRealTimers();
});

function collection(name = 'FF14 Mounts'): Collection {
	const result = createCollection('g1', name, NOW);
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function item(of: Collection, name: string, category = 'Trials'): GuildItem {
	const result = addItem('g1', of.id, { name, category });
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

function interactionFor(subcommand: string, options: Omit<MockOptionsConfig, 'subcommand'> = {}) {
	const user = ME;
	return createMockInteraction({ inCachedGuild: true, guild: GUILD, user, options: { subcommand, ...options } });
}

async function run(subcommand: string, options: Omit<MockOptionsConfig, 'subcommand'> = {}) {
	const interaction = interactionFor(subcommand, options);
	await collectionCommand.execute(interaction as never);
	return interaction;
}

async function runText(subcommand: string, options: Omit<MockOptionsConfig, 'subcommand'> = {}) {
	return replyContent(await run(subcommand, options));
}

function replyOf(interaction: ReturnType<typeof createMockInteraction>) {
	const [[reply]] = interaction.reply.mock.calls as [[Record<string, unknown>]];
	return reply;
}

function embedOf(interaction: ReturnType<typeof createMockInteraction>): APIEmbed {
	const [embed] = replyOf(interaction)['embeds'] as { toJSON(): APIEmbed }[];
	return embed!.toJSON();
}

const isEphemeral = (interaction: ReturnType<typeof createMockInteraction>) =>
	replyOf(interaction)['flags'] === MessageFlags.Ephemeral;

describe('/collection', () => {
	it('is guild-only, open to every member, with its subcommands in order', () => {
		const json = collectionCommand.data.toJSON();
		expect(json.contexts).toEqual([0]);
		expect(json.default_member_permissions).toBeUndefined();
		expect(json.options?.map((o) => o.name)).toEqual(['add', 'remove', 'view', 'list', 'needs', 'join', 'leave']);
	});

	it('autocompletes item, collection and category, within their lengths', () => {
		const options = new Map(
			(collectionCommand.data.toJSON().options ?? []).map((sub) => [
				sub.name,
				(sub as { options?: Record<string, unknown>[] }).options ?? [],
			]),
		);
		expect(options.get('add')).toEqual([
			expect.objectContaining({
				name: 'item',
				type: ApplicationCommandOptionType.String,
				required: true,
				autocomplete: true,
				max_length: 100,
			}),
		]);
		expect(options.get('view')!.map((o) => o['name'])).toEqual(['collection', 'member', 'category']);
		expect(options.get('view')![0]).toMatchObject({ autocomplete: true });
		expect(options.get('view')![0]!['required']).toBeFalsy();
		expect(options.get('view')![1]).toMatchObject({ type: ApplicationCommandOptionType.User });
		expect(options.get('list')![1]).toMatchObject({
			name: 'category',
			autocomplete: true,
			max_length: MAX_CATEGORY_LENGTH,
		});
		expect(options.get('leave')!.map((o) => o['name'])).toEqual(['collection']);
	});

	it('refuses outside a server', async () => {
		const interaction = createMockInteraction({ inCachedGuild: false, options: { subcommand: 'list' } });
		await collectionCommand.execute(interaction as never);
		expect(replyContent(interaction)).toContain('only be used in a server');
	});
});

describe('/collection add', () => {
	it('marks an item obtained, with progress, ephemerally', async () => {
		const mounts = collection();
		const kirin = item(mounts, 'Kirin');
		item(mounts, 'Ifrit');

		const interaction = await run('add', { strings: { item: String(kirin.id) } });

		expect(replyContent(interaction)).toBe('Marked **Kirin** as obtained in **FF14 Mounts** (1 / 2).');
		expect(isEphemeral(interaction)).toBe(true);
		expect(getObtainedItemIds(mounts.id, 'u1')).toEqual(new Set([kirin.id]));
		expect(isCollectionMember(mounts.id, 'u1')).toBe(true);
	});

	it('says so when the member already has it', async () => {
		const mounts = collection();
		const kirin = item(mounts, 'Kirin');
		markObtained('g1', kirin.id, 'u1', 'u1', NOW);

		expect(await runText('add', { strings: { item: 'kirin' } })).toBe(
			'You already have **Kirin** in **FF14 Mounts** (1 / 1).',
		);
	});

	it('takes a typed name, and says when no item has it', async () => {
		collection();
		expect(await runText('add', { strings: { item: 'Nope_' } })).toBe(
			"No item named **Nope\\_** in this server's collections. Pick one from the list as you type.",
		);
	});

	it('asks to pick from the list when several collections have the name', async () => {
		item(collection('FF14 Mounts'), 'Kirin');
		item(collection('Minions'), 'Kirin');

		expect(await runText('add', { strings: { item: 'Kirin' } })).toBe(
			'**Kirin** is in several collections (**FF14 Mounts**, **Minions**): pick the one you mean from the list as you type.',
		);
	});

	it("doesn't reach another server's item by its id", async () => {
		const result = createCollection('g2', 'Theirs', NOW);
		if (!result.ok) throw new Error(result.error);
		const theirs = addItem('g2', result.value.id, { name: 'Kirin', category: '' });
		if (!theirs.ok) throw new Error(theirs.error);

		expect(await runText('add', { strings: { item: String(theirs.value.id) } })).toContain('No item named');
		expect(getObtainedItemIds(result.value.id, 'u1').size).toBe(0);
	});
});

describe('/collection remove', () => {
	it('unmarks an item, with progress', async () => {
		const mounts = collection();
		const kirin = item(mounts, 'Kirin');
		markObtained('g1', kirin.id, 'u1', 'u1', NOW);

		const interaction = await run('remove', { strings: { item: String(kirin.id) } });

		expect(replyContent(interaction)).toBe('Marked **Kirin** as missing in **FF14 Mounts** (0 / 1).');
		expect(isEphemeral(interaction)).toBe(true);
		expect(getObtainedItemIds(mounts.id, 'u1').size).toBe(0);
	});

	it("says so when the member hadn't marked it", async () => {
		const kirin = item(collection(), 'Kirin');
		expect(await runText('remove', { strings: { item: String(kirin.id) } })).toBe(
			"You hadn't marked **Kirin** in **FF14 Mounts** (0 / 1).",
		);
	});

	it('says when no item has the name', async () => {
		expect(await runText('remove', { strings: { item: 'Kirin' } })).toContain('No item named **Kirin**');
	});
});

describe('/collection view', () => {
	it("shows the caller's own collection publicly, pinging nobody", async () => {
		const mounts = collection();
		const kirin = item(mounts, 'Kirin');
		item(mounts, 'Ifrit');
		markObtained('g1', kirin.id, 'u1', 'u1', NOW);

		const interaction = await run('view');

		expect(isEphemeral(interaction)).toBe(false);
		expect(replyOf(interaction)['allowedMentions']).toEqual({ parse: [] });
		const embed = embedOf(interaction);
		expect(embed.title).toBe('Alex · FF14 Mounts');
		expect(embed.description).toBe('**1 / 2** obtained');
		expect(embed.fields).toEqual([{ name: 'Trials · 1 / 2', value: '✅ Kirin\n❌ Ifrit' }]);
	});

	it("shows another member's, saying they haven't joined", async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		const sam = { id: 'u2', username: 'sam', displayName: 'Sam' };

		const embed = embedOf(await run('view', { users: { member: sam } }));

		expect(embed.title).toBe('Sam · FF14 Mounts');
		expect(embed.description).toContain("Sam hasn't joined this collection");
		expect(embed.fields).toEqual([{ name: 'Trials · 0 / 1', value: '❌ Kirin' }]);
	});

	it('shows one category, matched in any case', async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		item(mounts, 'Fat Chocobo', 'Shop');
		joinCollection('g1', mounts.id, 'u1', NOW);

		const embed = embedOf(await run('view', { strings: { category: 'shop' } }));

		expect(embed.title).toBe('Alex · FF14 Mounts · Shop');
		expect(embed.description).toBe('**0 / 1** obtained');
		expect(embed.fields).toEqual([{ name: 'Shop · 0 / 1', value: '❌ Fat Chocobo' }]);
	});

	it('names the categories when the one given is unknown', async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		item(mounts, 'Fat Chocobo', 'Gold_Saucer');

		const interaction = await run('view', { strings: { category: 'Raids' } });

		expect(replyContent(interaction)).toBe(
			'**FF14 Mounts** has no category **Raids**. Its categories: Trials, Gold\\_Saucer.',
		);
		expect(isEphemeral(interaction)).toBe(true);
	});

	it('says a collection without items has no categories', async () => {
		collection();
		expect(await runText('view', { strings: { category: 'Raids' } })).toBe(
			'**FF14 Mounts** has no category **Raids**. It has no items yet.',
		);
	});

	it('keeps a long list of categories within a message', async () => {
		const mounts = collection();
		for (let i = 0; i < 100; i++) item(mounts, `Item ${i}`, `Category ${i}`.padEnd(MAX_CATEGORY_LENGTH, 'x'));

		const text = await runText('view', { strings: { category: 'Raids' } });

		expect(text.length).toBeLessThanOrEqual(2000);
		expect(text).toMatch(/…and \d+ more\.$/);
	});

	it('treats a blank category as none', async () => {
		item(collection(), 'Kirin');
		expect(embedOf(await run('view', { strings: { category: '  ' } })).title).toBe('Alex · FF14 Mounts');
	});

	it('says when the server has no collections', async () => {
		const interaction = await run('view');
		expect(replyContent(interaction)).toBe(
			'This server has no collections yet. A moderator creates one with `/collectionadmin create`.',
		);
		expect(isEphemeral(interaction)).toBe(true);
	});

	it('asks to choose when the server has several', async () => {
		collection('FF14 Mounts');
		collection('Minions');
		expect(await runText('view')).toBe('This server has several collections: choose one with the `collection` option.');
	});

	it('takes a collection by name or id, and says when none has it', async () => {
		collection('FF14 Mounts');
		const minions = collection('Minions');
		expect(embedOf(await run('view', { strings: { collection: 'minions' } })).title).toBe('Alex · Minions');
		expect(embedOf(await run('view', { strings: { collection: String(minions.id) } })).title).toBe('Alex · Minions');
		expect(await runText('view', { strings: { collection: 'Cards' } })).toBe(
			'No collection named **Cards** in this server. Pick one from the list as you type.',
		);
	});
	it('keeps the reply to a long unknown collection name within a message', async () => {
		collection();
		const text = await runText('view', { strings: { collection: '_'.repeat(100) } });
		expect(text.length).toBeLessThanOrEqual(2000);
		expect(text).toContain('No collection named **\\_\\_');
	});
});

describe('/collection list', () => {
	it("shows a collection's items publicly", async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		item(mounts, 'Fat Chocobo', 'Shop');

		const interaction = await run('list');

		expect(isEphemeral(interaction)).toBe(false);
		expect(replyOf(interaction)['allowedMentions']).toEqual({ parse: [] });
		expect(embedOf(interaction)).toMatchObject({
			title: 'FF14 Mounts',
			description: '2 items in 2 categories',
			fields: [
				{ name: 'Trials · 1', value: 'Kirin' },
				{ name: 'Shop · 1', value: 'Fat Chocobo' },
			],
		});
	});

	it('shows one category', async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		item(mounts, 'Fat Chocobo', 'Shop');

		expect(embedOf(await run('list', { strings: { category: 'SHOP' } })).fields).toEqual([
			{ name: 'Shop · 1', value: 'Fat Chocobo' },
		]);
	});

	it('names the categories when the one given is unknown', async () => {
		item(collection(), 'Kirin');
		expect(await runText('list', { strings: { category: 'Raids' } })).toContain('Its categories: Trials.');
	});

	it('says when the server has no collections', async () => {
		expect(await runText('list')).toContain('no collections yet');
	});
});

describe('/collection needs', () => {
	it('names the members missing an item, longest-standing first, pinging nobody', async () => {
		const mounts = collection();
		const kirin = item(mounts, 'Kirin');
		joinCollection('g1', mounts.id, 'u3', NOW + 2);
		joinCollection('g1', mounts.id, 'u2', NOW + 1);
		joinCollection('g1', mounts.id, 'u4', NOW + 3);
		markObtained('g1', kirin.id, 'u4', 'u4', NOW + 4);

		const interaction = await run('needs', { strings: { item: String(kirin.id) } });

		expect(replyContent(interaction)).toBe(
			'**Kirin** (**FF14 Mounts**) is still needed by 2 members, longest-standing first:\n<@u2>, <@u3>',
		);
		expect(replyOf(interaction)['allowedMentions']).toEqual({ parse: [] });
		expect(isEphemeral(interaction)).toBe(false);
	});

	it('says one member', async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		joinCollection('g1', mounts.id, 'u2', NOW);
		expect(await runText('needs', { strings: { item: 'Kirin' } })).toContain('still needed by 1 member,');
	});

	it('says when everyone has it', async () => {
		const mounts = collection();
		const kirin = item(mounts, 'Kirin');
		markObtained('g1', kirin.id, 'u2', 'u2', NOW);
		expect(await runText('needs', { strings: { item: 'Kirin' } })).toBe('Everyone in **FF14 Mounts** has **Kirin**.');
	});

	it('says when nobody has joined', async () => {
		item(collection(), 'Kirin');
		expect(await runText('needs', { strings: { item: 'Kirin' } })).toBe(
			'Nobody has joined **FF14 Mounts** yet: `/collection join` adds you.',
		);
	});

	it('fits a long list in one message, counting the rest', async () => {
		const mounts = collection();
		item(mounts, 'Kirin');
		for (let i = 0; i < 200; i++) joinCollection('g1', mounts.id, `${100000000000000000n + BigInt(i)}`, NOW + i);

		const text = await runText('needs', { strings: { item: 'Kirin' } });

		expect(text.length).toBeLessThanOrEqual(2000);
		expect(text).toMatch(/is still needed by 200 members/);
		const shown = text.match(/<@\d+>/g)!.length;
		expect(text).toMatch(new RegExp(` …and ${200 - shown} more$`));
	});

	it('says when no item has the name', async () => {
		expect(await runText('needs', { strings: { item: 'Kirin' } })).toContain('No item named **Kirin**');
	});
});

describe('/collection join', () => {
	it('joins the collection, ephemerally', async () => {
		const mounts = collection();
		const interaction = await run('join');
		expect(replyContent(interaction)).toBe('You joined **FF14 Mounts**. Mark what you have with `/collection add`.');
		expect(isEphemeral(interaction)).toBe(true);
		expect(isCollectionMember(mounts.id, 'u1')).toBe(true);
	});

	it('says when already in it', async () => {
		const mounts = collection();
		joinCollection('g1', mounts.id, 'u1', NOW);
		expect(await runText('join')).toBe("You're already in **FF14 Mounts**.");
	});

	it('says when the server has no collections', async () => {
		expect(await runText('join')).toContain('no collections yet');
	});
});

describe('/collection leave', () => {
	function memberWithOne() {
		const mounts = collection();
		const kirin = item(mounts, 'Kirin');
		markObtained('g1', kirin.id, 'u1', 'u1', NOW);
		return mounts;
	}

	it('asks first, then leaves with the entries', async () => {
		const mounts = memberWithOne();
		const interaction = interactionFor('leave');
		const click = createMockButtonClick('confirm', 'u1');
		answerWith(interaction, click);

		await collectionCommand.execute(interaction as never);

		expect(replyOf(interaction)).toMatchObject({
			content: 'Leave **FF14 Mounts**? The 1 item you marked as obtained in it will be deleted.',
			flags: MessageFlags.Ephemeral,
		});
		expect(click.update).toHaveBeenCalledWith({
			content: 'You left **FF14 Mounts**, and what you marked in it was deleted.',
			components: [],
		});
		expect(isCollectionMember(mounts.id, 'u1')).toBe(false);
		expect(getObtainedItemIds(mounts.id, 'u1').size).toBe(0);
	});

	it('counts several items in the question', async () => {
		const mounts = memberWithOne();
		markObtained('g1', item(mounts, 'Ifrit').id, 'u1', 'u1', NOW);
		const interaction = interactionFor('leave');
		answerWith(interaction, createMockButtonClick('cancel', 'u1'));

		await collectionCommand.execute(interaction as never);

		expect(replyContent(interaction)).toContain('The 2 items you marked');
	});

	it('changes nothing on Cancel', async () => {
		const mounts = memberWithOne();
		const interaction = interactionFor('leave');
		answerWith(interaction, createMockButtonClick('cancel', 'u1'));

		await collectionCommand.execute(interaction as never);

		expect(isCollectionMember(mounts.id, 'u1')).toBe(true);
		expect(getObtainedItemIds(mounts.id, 'u1').size).toBe(1);
	});

	it('says when the collection was deleted while asking', async () => {
		const mounts = memberWithOne();
		const interaction = interactionFor('leave');
		const click = createMockButtonClick('confirm', 'u1');
		answerWith(interaction, click).mockImplementation(() => {
			deleteCollection('g1', mounts.id);
			return Promise.resolve(click);
		});

		await collectionCommand.execute(interaction as never);

		expect(click.update).toHaveBeenCalledWith({
			content: '**FF14 Mounts** is no longer in this server: a moderator deleted it.',
			components: [],
		});
	});

	it('says when the member was taken out while asking', async () => {
		const mounts = memberWithOne();
		const interaction = interactionFor('leave');
		const click = createMockButtonClick('confirm', 'u1');
		answerWith(interaction, click).mockImplementation(() => {
			leaveCollection('g1', mounts.id, 'u1');
			return Promise.resolve(click);
		});

		await collectionCommand.execute(interaction as never);

		expect(click.update).toHaveBeenCalledWith({
			content: "You're no longer in **FF14 Mounts**: nothing to delete.",
			components: [],
		});
	});

	it("says so, without asking, when the member isn't in it", async () => {
		collection();
		const interaction = await run('leave');
		expect(replyContent(interaction)).toBe("You're not in **FF14 Mounts**.");
		expect(replyOf(interaction)['components']).toBeUndefined();
	});

	it('says when the server has no collections', async () => {
		expect(await runText('leave')).toContain('no collections yet');
	});
});

describe('/collection autocomplete', () => {
	function autocomplete(
		focusedName: string,
		focused: string,
		{
			subcommand = 'add',
			strings = {},
			inCachedGuild = true,
		}: Partial<MockOptionsConfig> & { inCachedGuild?: boolean } = {},
	) {
		return createMockInteraction({
			isAutocomplete: true,
			inCachedGuild,
			guild: GUILD,
			user: ME,
			focusedName,
			focused,
			options: { subcommand, strings },
		});
	}

	async function choices(...args: Parameters<typeof autocomplete>) {
		const interaction = autocomplete(...args);
		await collectionCommand.autocomplete(interaction as never);
		const [[answer]] = interaction.respond.mock.calls as [[{ name: string; value: string }[]]];
		return answer;
	}

	function twoCollections() {
		const mounts = collection('FF14 Mounts');
		const minions = collection('Minions');
		const kirin = item(mounts, 'Kirin');
		const ifrit = item(mounts, 'Ifrit');
		const wind = item(minions, 'Wind-up Kirin', 'Shop');
		const cactuar = item(minions, 'Cactuar', 'Shop');
		markObtained('g1', kirin.id, 'u1', 'u1', NOW);
		markObtained('g1', wind.id, 'u1', 'u1', NOW);
		return { mounts, minions, kirin, ifrit, wind, cactuar };
	}

	it('answers nothing outside a server', async () => {
		item(collection(), 'Kirin');
		expect(await choices('item', '', { inCachedGuild: false })).toEqual([]);
	});

	it("offers add the items the member doesn't have, across collections", async () => {
		const { ifrit, cactuar } = twoCollections();
		expect(await choices('item', '', { subcommand: 'add' })).toEqual([
			{ name: 'Cactuar (Minions)', value: String(cactuar.id) },
			{ name: 'Ifrit (FF14 Mounts)', value: String(ifrit.id) },
		]);
	});

	it('offers remove the items the member has', async () => {
		const { kirin, wind } = twoCollections();
		expect(await choices('item', 'kir', { subcommand: 'remove' })).toEqual([
			{ name: 'Kirin (FF14 Mounts)', value: String(kirin.id) },
			{ name: 'Wind-up Kirin (Minions)', value: String(wind.id) },
		]);
	});

	it('offers needs every item', async () => {
		twoCollections();
		expect(await choices('item', '', { subcommand: 'needs' })).toHaveLength(4);
	});

	it('offers the collections', async () => {
		const { mounts } = twoCollections();
		expect(await choices('collection', 'ff', { subcommand: 'view' })).toEqual([
			{ name: 'FF14 Mounts', value: String(mounts.id) },
		]);
	});

	it('offers the categories of the collection chosen', async () => {
		const { minions } = twoCollections();
		expect(await choices('category', '', { subcommand: 'view', strings: { collection: String(minions.id) } })).toEqual([
			{ name: 'Shop', value: 'Shop' },
		]);
		expect(await choices('category', '', { subcommand: 'list' })).toEqual([]);
	});

	it('answers nothing for an option it does not know', async () => {
		twoCollections();
		expect(await choices('member', '', { subcommand: 'view' })).toEqual([]);
	});
});
