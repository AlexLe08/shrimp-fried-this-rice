import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageFlags } from 'discord.js';
import minecraftCommand from '../../../src/minecraft/commands/minecraft.ts';
import { LINK_CODES_PER_WINDOW, createLinkCodeRequests } from '../../../src/dashboard/app.ts';
import type { RunningLinking } from '../../../src/dashboard/server.ts';
import { __resetForTests } from '../../../src/core/database.ts';
import { HelperHub } from '../../../src/minecraft/helperHub.ts';
import { LinkCodes } from '../../../src/minecraft/linking.ts';
import { createBridge, getLink, saveLink, type LinkPicture } from '../../../src/minecraft/storage.ts';
import { createMockInteraction, replyContent, type MockOptionsConfig } from '../../mockInteraction.ts';

// What the running dashboard would give the commands; null while it's off.
const running = vi.hoisted(() => ({
	linking: null as RunningLinking | null,
	hub: null as HelperHub | null,
}));
vi.mock('../../../src/dashboard/server.ts', () => ({
	runningLinking: () => running.linking,
	runningHelperHub: () => running.hub,
}));

const NOW = Date.UTC(2026, 11, 1, 12);
const MOJANG_UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const OTHER_UUID = '853c80ef-3c37-49fd-aa49-938b674adae6';

beforeEach(() => {
	__resetForTests();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
	running.linking = { linkCodes: new LinkCodes(), linkCodeRequests: createLinkCodeRequests(Date.now) };
	running.hub = new HelperHub();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function pairedBridge(serverName = 'Survival', guildId = 'g1') {
	return createBridge({
		guildId,
		chat: { channelId: 'c1', webhookId: '901', token: 'tok-chat' },
		alerts: { channelId: 'c2', webhookId: '902', token: 'tok-alerts' },
		keys: { request: Buffer.alloc(32, 1), response: Buffer.alloc(32, 2) },
		serverName,
		now: NOW,
	});
}

function link(bridgeId: string, name: string, userId = 'u1', uuid = MOJANG_UUID) {
	return saveLink({ bridgeId, name, userId, uuid, now: NOW });
}

async function run(subcommand: string, strings: MockOptionsConfig['strings'] = {}, userId = 'u1') {
	const interaction = createMockInteraction({
		guild: { id: 'g1' },
		user: { id: userId, username: 'alex' },
		options: { subcommand, strings },
	});
	await minecraftCommand.execute(interaction as never);
	return { interaction, content: replyContent(interaction) };
}

/** What the bridge's helper would get at its next poll. */
async function queued(hub: HelperHub, bridgeId: string): Promise<unknown[]> {
	const hangUp = new AbortController();
	const poll = hub.poll(bridgeId, hub.connect(bridgeId), hangUp.signal);
	hangUp.abort();
	const result = await poll;
	return result.kind === 'messages' ? result.messages : [];
}

describe('/minecraft', () => {
	it('is for any member, only in a server, with link then avatar', () => {
		const json = minecraftCommand.data.toJSON();
		expect(json.default_member_permissions).toBeUndefined();
		expect(json.contexts).toEqual([0]);
		expect(json.options?.map((option) => option.name)).toEqual(['link', 'avatar']);
	});

	it('refuses outside a server', async () => {
		const interaction = createMockInteraction({ inCachedGuild: false, options: { subcommand: 'link' } });
		await minecraftCommand.execute(interaction as never);
		expect(replyContent(interaction)).toContain('only be used in a server');
	});
});

describe('/minecraft link', () => {
	it("gives a code the helper's report is checked against, privately, naming where and as whom to type it", async () => {
		const bridge = pairedBridge();

		const { interaction, content } = await run('link', { name: 'Steve' });

		const code = /!link (\d{6})/.exec(content)?.[1];
		expect(code).toBeDefined();
		expect(running.linking!.linkCodes.check(bridge.id, 'steve', code!, false)).toEqual({ kind: 'right', userId: 'u1' });
		expect(content).toContain('on **Survival**, logged in as **Steve**, within 10 minutes');
		expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.Ephemeral }));
	});

	it("doesn't let a Minecraft name's underscores become markdown", async () => {
		pairedBridge('Big_Survival_World');

		const { content } = await run('link', { name: 'Steve_1' });

		expect(content).toContain('**Big\\_Survival\\_World**');
		expect(content).toContain('**Steve\\_1**');
	});

	it('says so when the server has no Minecraft server', async () => {
		pairedBridge('Elsewhere', 'g2');

		expect((await run('link', { name: 'Steve' })).content).toBe('This server has no Minecraft server to link to yet.');
	});

	it('asks which Minecraft server when there are several, and takes one by autocomplete or typed name', async () => {
		const survival = pairedBridge('Survival');
		const creative = pairedBridge('Creative');

		expect((await run('link', { name: 'Steve' })).content).toContain('choose one with `server:`');

		const byId = await run('link', { name: 'Steve', server: creative.id });
		const byName = await run('link', { name: 'Alex', server: ' survival ' });

		expect(byId.content).toContain('on **Creative**');
		expect(byName.content).toContain('on **Survival**');
		const codeIn = (content: string) => /!link (\d{6})/.exec(content)![1]!;
		const { linkCodes } = running.linking!;
		expect(linkCodes.check(creative.id, 'Steve', codeIn(byId.content), false)).toEqual({ kind: 'right', userId: 'u1' });
		expect(linkCodes.check(survival.id, 'Alex', codeIn(byName.content), false)).toEqual({
			kind: 'right',
			userId: 'u1',
		});
	});

	it("refuses another Discord server's Minecraft server, and one it can't find", async () => {
		pairedBridge('Survival');
		const elsewhere = pairedBridge('Elsewhere', 'g2');

		const other = await run('link', { name: 'Steve', server: elsewhere.id });
		const unknown = await run('link', { name: 'Steve', server: 'Skyblock' });

		expect(other.content).toContain("There's no Minecraft server called");
		expect(unknown.content).toBe(
			"There's no Minecraft server called **Skyblock** here. Pick one from the list `server:` offers.",
		);
		expect(running.linking!.linkCodes.check(elsewhere.id, 'Steve', '000000', false)).toEqual({ kind: 'none' });
	});

	it('asks to pick from the list when several Minecraft servers share the name typed', async () => {
		pairedBridge('Survival');
		pairedBridge('Survival');

		expect((await run('link', { name: 'Steve', server: 'survival' })).content).toBe(
			'Several Minecraft servers here are called **survival**. Pick one from the list `server:` offers.',
		);
	});

	it("refuses a name Minecraft wouldn't allow, giving no code", async () => {
		const bridge = pairedBridge();

		const { content } = await run('link', { name: 'Steve Two' });

		expect(content).toBe('A Minecraft name is 1 to 16 letters A to Z, digits or underscores.');
		expect(running.linking!.linkCodes.check(bridge.id, 'Steve Two', '000000', false)).toEqual({ kind: 'none' });
	});

	it("gives no code while the dashboard's server is off, as no helper could report it", async () => {
		pairedBridge();
		running.linking = null;

		expect((await run('link', { name: 'Steve' })).content).toBe(
			"Linking isn't available right now. Please try again later.",
		);
	});

	it(`counts against the dashboard's limit of ${LINK_CODES_PER_WINDOW} codes per account`, async () => {
		pairedBridge();
		for (let i = 0; i < LINK_CODES_PER_WINDOW - 1; i++) running.linking!.linkCodeRequests.take('u1');
		expect((await run('link', { name: 'Steve' })).content).toContain('!link');

		const limited = await run('link', { name: 'Steve' });
		const someoneElse = await run('link', { name: 'Alex' }, 'u2');

		expect(limited.content).toBe(
			`You've asked for several codes in the last few minutes. Try again <t:${Math.floor(NOW / 1000) + 600}:R>.`,
		);
		expect(someoneElse.content).toContain('!link');
	});
});

describe('/minecraft avatar', () => {
	const pictureOf = (bridgeId: string, name: string): LinkPicture | undefined => getLink(bridgeId, name)?.picture;

	it('sets the picture of the only name the member linked, and tells a connected helper', async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Steve');

		const { interaction, content } = await run('avatar', { choice: 'discord' });

		expect(pictureOf(bridge.id, 'Steve')).toBe('discord');
		expect(content).toBe(
			'Your Minecraft chat as **Steve** on **Survival** now shows your Discord picture in this server in Discord.',
		);
		expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.Ephemeral }));
		expect(await queued(running.hub!, bridge.id)).toEqual([{ kind: 'link-changed', name: 'Steve' }]);
	});

	it("still saves the choice while the dashboard's server is off", async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Steve');
		running.hub = null;

		await run('avatar', { choice: 'skin' });

		expect(pictureOf(bridge.id, 'Steve')).toBe('skin');
	});

	it('sends a member with no link to /minecraft link first', async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Alex', 'u2');

		expect((await run('avatar', { choice: 'skin' })).content).toBe(
			"You haven't linked a Minecraft name in this server. Run `/minecraft link` first.",
		);
		expect(pictureOf(bridge.id, 'Alex')).toBe('default');
	});

	it('asks which name when the member linked several, and sets the one named, without case', async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Steve');
		link(bridge.id, 'Steve_Alt', 'u1', OTHER_UUID);

		expect((await run('avatar', { choice: 'skin' })).content).toBe(
			"You've linked several Minecraft names: choose one with `name:`.",
		);
		await run('avatar', { choice: 'generated', name: 'steve_alt' });

		expect(pictureOf(bridge.id, 'Steve_Alt')).toBe('generated');
		expect(pictureOf(bridge.id, 'Steve')).toBe('default');
	});

	it('asks which Minecraft server when the name is linked on several', async () => {
		const survival = pairedBridge('Survival');
		const creative = pairedBridge('Creative');
		link(survival.id, 'Steve');
		link(creative.id, 'Steve');

		expect((await run('avatar', { choice: 'skin', name: 'Steve' })).content).toBe(
			"You've linked **Steve** on several Minecraft servers: choose one with `server:`.",
		);
		await run('avatar', { choice: 'skin', name: 'Steve', server: creative.id });

		expect(pictureOf(creative.id, 'Steve')).toBe('skin');
		expect(pictureOf(survival.id, 'Steve')).toBe('default');
	});

	it("never changes someone else's link to a name", async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Steve');
		link(bridge.id, 'Alex', 'u2');

		const { content } = await run('avatar', { choice: 'skin', name: 'Alex' });

		expect(content).toBe(
			"You haven't linked **Alex**. `name:` lists the names you've linked; `/minecraft link` links another.",
		);
		expect(pictureOf(bridge.id, 'Alex')).toBe('default');
	});

	it('names the Minecraft server when the member has no link there', async () => {
		pairedBridge('Creative');
		const survival = pairedBridge('Survival');
		link(survival.id, 'Steve');

		const { content } = await run('avatar', { choice: 'skin', server: 'Creative' });

		expect(content).toBe(
			"You haven't linked a Minecraft name on **Creative**. `name:` lists the names you've linked; `/minecraft link` links another.",
		);
	});

	it('takes each of the fixed choices', async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Steve');
		const choices = minecraftCommand.data.toJSON().options?.find((option) => option.name === 'avatar') as {
			options: { name: string; choices?: { value: string }[] }[];
		};

		const values = choices.options.find((option) => option.name === 'choice')!.choices!.map((choice) => choice.value);
		expect(values).toEqual(['discord', 'skin', 'generated', 'default']);
		for (const value of values) {
			await run('avatar', { choice: value });
			expect(pictureOf(bridge.id, 'Steve')).toBe(value);
		}
	});
});

describe('/minecraft autocomplete', () => {
	async function autocomplete(
		subcommand: string,
		focusedName: string,
		focused: string,
		strings: MockOptionsConfig['strings'] = {},
		inCachedGuild = true,
	) {
		const interaction = createMockInteraction({
			inCachedGuild,
			guild: { id: 'g1' },
			user: { id: 'u1', username: 'alex' },
			isAutocomplete: true,
			focusedName,
			focused,
			options: { subcommand, strings },
		});
		await minecraftCommand.autocomplete(interaction as never);
		const [[choices]] = interaction.respond.mock.calls as [[{ name: string; value: string }[]]];
		return choices;
	}

	it("offers link this Discord server's Minecraft servers by id, those starting with the text first", async () => {
		const survival = pairedBridge('Survival');
		const sky = pairedBridge('Skyblock Survival');
		pairedBridge('Creative');
		pairedBridge('Survival Two', 'g2');

		expect(await autocomplete('link', 'server', 'surv')).toEqual([
			{ name: 'Survival', value: survival.id },
			{ name: 'Skyblock Survival', value: sky.id },
		]);
	});

	it('offers avatar only the Minecraft servers where the member linked a name (starting with name:, if given)', async () => {
		const survival = pairedBridge('Survival');
		const creative = pairedBridge('Creative');
		pairedBridge('Skyblock');
		link(survival.id, 'Steve');
		link(creative.id, 'Steve_Alt', 'u1', OTHER_UUID);
		link(creative.id, 'Alex', 'u2');

		expect(await autocomplete('avatar', 'server', '')).toEqual([
			{ name: 'Creative', value: creative.id },
			{ name: 'Survival', value: survival.id },
		]);
		expect(await autocomplete('avatar', 'server', '', { name: 'steve' })).toEqual([
			{ name: 'Creative', value: creative.id },
			{ name: 'Survival', value: survival.id },
		]);
		expect(await autocomplete('avatar', 'server', '', { name: 'steve_' })).toEqual([
			{ name: 'Creative', value: creative.id },
		]);
	});

	it("offers the member's own linked names, naming their servers when there are several", async () => {
		const survival = pairedBridge('Survival');
		const creative = pairedBridge('Creative');
		link(survival.id, 'Steve');
		link(creative.id, 'Steve');
		link(creative.id, 'Steve_Alt', 'u1', OTHER_UUID);
		link(survival.id, 'Alex', 'u2');

		expect(await autocomplete('avatar', 'name', '')).toEqual([
			{ name: 'Steve · Creative, Survival', value: 'Steve' },
			{ name: 'Steve_Alt · Creative', value: 'Steve_Alt' },
		]);
		expect(await autocomplete('avatar', 'name', 'alt', { server: survival.id })).toEqual([]);
		expect(await autocomplete('avatar', 'name', '', { server: survival.id })).toEqual([
			{ name: 'Steve · Survival', value: 'Steve' },
		]);
	});

	it('offers names alone when the server has one Minecraft server', async () => {
		const bridge = pairedBridge();
		link(bridge.id, 'Steve');

		expect(await autocomplete('avatar', 'name', 'st')).toEqual([{ name: 'Steve', value: 'Steve' }]);
	});

	it('offers nothing outside a server', async () => {
		pairedBridge();
		expect(await autocomplete('link', 'server', '', {}, false)).toEqual([]);
	});
});
