import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RESTJSONErrorCodes } from 'discord.js';
import { __resetForTests } from '../../src/core/database.ts';
import { hashName, skinUrl } from '../../src/minecraft/bridge/avatars.ts';
import { HelperHub, LEASE_MS, MESSAGE_HOLD_MS } from '../../src/minecraft/helperHub.ts';
import type { LinkedMember } from '../../src/minecraft/linkedMember.ts';
import { linkedPictureFor, queueLinkChanged, readJoinReport } from '../../src/minecraft/linkedPictures.ts';
import {
	createBridge,
	getBridgeLinks,
	saveLink,
	setLinkPicture,
	type LinkPicture,
	type MinecraftBridge,
} from '../../src/minecraft/storage.ts';

const STEVE_UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const OTHER_UUID = '853c80ef-3c37-49fd-aa49-938b674adae6';
// What an offline-mode server makes up from the name: version 3, no Mojang account.
const OFFLINE_UUID = 'b50ad385-829d-3141-a216-7e7d7539ba7f';

let bridge: MinecraftBridge;

beforeEach(() => {
	__resetForTests();
	bridge = createBridge({
		guildId: 'g1',
		chat: { channelId: 'chat', webhookId: 'wh-chat', token: 'tok-chat' },
		alerts: { channelId: 'alerts', webhookId: 'wh-alerts', token: 'tok-alerts' },
		keys: { request: Buffer.alloc(32, 1), response: Buffer.alloc(32, 2) },
		serverName: 'Survival',
		now: 1000,
	});
	saveLink({ bridgeId: bridge.id, name: 'Steve', userId: 'u1', uuid: STEVE_UUID, now: 2000 });
});

afterEach(() => {
	vi.restoreAllMocks();
});

function choose(picture: LinkPicture) {
	expect(setLinkPicture(bridge.id, 'Steve', 'u1', picture)).toBe(true);
}

function member(): LinkedMember & { displayAvatarURL: ReturnType<typeof vi.fn> } {
	return {
		displayAvatarURL: vi.fn(
			(options?: { extension?: string; size?: number }) =>
				`https://cdn.discordapp.com/guilds/g1/users/u1/avatars/abc.${options?.extension ?? 'webp'}?size=${options?.size ?? ''}`,
		),
	};
}

function guildWith(answer: () => Promise<LinkedMember>) {
	return { id: 'g1', members: { fetch: vi.fn(answer) } };
}

const noGuild = () => undefined;

describe('readJoinReport', () => {
	it('takes a name and a UUID, keeping the UUID in the log’s form', () => {
		expect(readJoinReport({ player: 'Steve', uuid: STEVE_UUID.toUpperCase() })).toEqual({
			player: 'Steve',
			uuid: STEVE_UUID,
		});
	});

	it.each([
		['no object', null],
		['a name Minecraft refuses', { player: 'not a name', uuid: STEVE_UUID }],
		['no UUID', { player: 'Steve' }],
		['a UUID without dashes, never matching a link', { player: 'Steve', uuid: STEVE_UUID.replace(/-/g, '') }],
		['a UUID that isn’t one', { player: 'Steve', uuid: 'abc' }],
	])('refuses %s', (_what, message) => {
		expect(readJoinReport(message)).toBeNull();
	});
});

describe('linkedPictureFor', () => {
	it('answers null for a name nobody linked', async () => {
		await expect(linkedPictureFor(bridge, { player: 'Alex', uuid: STEVE_UUID }, noGuild)).resolves.toBeNull();
	});

	it('answers null for a link left to the bridge’s pictures, as every new link is', async () => {
		await expect(linkedPictureFor(bridge, { player: 'Steve', uuid: STEVE_UUID }, noGuild)).resolves.toBeNull();
	});

	it('answers null for another account under the linked name, so a name that changed hands carries nothing', async () => {
		choose('skin');
		const guild = guildWith(() => Promise.resolve(member()));

		await expect(linkedPictureFor(bridge, { player: 'Steve', uuid: OTHER_UUID }, () => guild)).resolves.toBeNull();
		await expect(linkedPictureFor(bridge, { player: 'Steve', uuid: OFFLINE_UUID }, () => guild)).resolves.toBeNull();
		expect(guild.members.fetch).not.toHaveBeenCalled();
	});

	it('finds the link whatever the case of the name', async () => {
		choose('skin');
		await expect(linkedPictureFor(bridge, { player: 'STEVE', uuid: STEVE_UUID }, noGuild)).resolves.toBe(
			skinUrl(STEVE_UUID),
		);
	});

	it("answers a skin with the account's face by its UUID, as the helper's own `skin` would", async () => {
		choose('skin');
		await expect(linkedPictureFor(bridge, { player: 'Steve', uuid: STEVE_UUID }, noGuild)).resolves.toBe(
			`https://mc-heads.net/avatar/${STEVE_UUID.replace(/-/g, '')}/128`,
		);
	});

	it('answers a generated picture with the one the name hashes to', async () => {
		choose('generated');
		await expect(linkedPictureFor(bridge, { player: 'Steve', uuid: STEVE_UUID }, noGuild)).resolves.toBe(
			`https://raw.githubusercontent.com/AlexLe08/shrimp-fried-this-rice/main/assets/mcbridge-avatars/${hashName('Steve')}.png`,
		);
	});

	it("answers `discord` with the member's picture in that server, asked of Discord, as a 128 px PNG", async () => {
		choose('discord');
		const linked = member();
		const guild = guildWith(() => Promise.resolve(linked));
		const guildOf = vi.fn(() => guild);

		const url = await linkedPictureFor(bridge, { player: 'Steve', uuid: STEVE_UUID }, guildOf);

		expect(url).toBe('https://cdn.discordapp.com/guilds/g1/users/u1/avatars/abc.png?size=128');
		expect(guildOf).toHaveBeenCalledWith('g1');
		expect(guild.members.fetch).toHaveBeenCalledWith({ user: 'u1', force: true, cache: false });
		expect(linked.displayAvatarURL).toHaveBeenCalledWith({ extension: 'png', size: 128 });
	});

	it('answers `discord` with null when the bot isn’t in the server, as after it left', async () => {
		choose('discord');
		await expect(linkedPictureFor(bridge, { player: 'Steve', uuid: STEVE_UUID }, noGuild)).resolves.toBeNull();
	});

	it('answers `discord` with null for a member who left, whose links are then deleted', async () => {
		choose('discord');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const gone = Object.assign(new Error('Unknown Member'), { code: RESTJSONErrorCodes.UnknownMember });
		const guild = guildWith(() => Promise.reject(gone));

		await expect(linkedPictureFor(bridge, { player: 'Steve', uuid: STEVE_UUID }, () => guild)).resolves.toBeNull();
		expect(getBridgeLinks(bridge.id)).toEqual([]);
	});

	it('answers `discord` with null when Discord can’t say, keeping the link', async () => {
		choose('discord');
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const guild = guildWith(() => Promise.reject(Object.assign(new Error('Service Unavailable'), { status: 503 })));

		await expect(linkedPictureFor(bridge, { player: 'Steve', uuid: STEVE_UUID }, () => guild)).resolves.toBeNull();
		expect(getBridgeLinks(bridge.id)).toHaveLength(1);
	});
});

describe('queueLinkChanged', () => {
	it("queues the name alone for the helper, held past chat's 30 s while its session lives", async () => {
		let time = 0;
		const hub = new HelperHub(() => time);
		const session = hub.connect(bridge.id);

		queueLinkChanged(hub, bridge.id, 'Steve');
		time += LEASE_MS - 1;
		expect(LEASE_MS - 1).toBeGreaterThan(MESSAGE_HOLD_MS);

		await expect(hub.poll(bridge.id, session)).resolves.toEqual({
			kind: 'messages',
			messages: [{ kind: 'link-changed', name: 'Steve' }],
		});
	});

	it('logs, never throws, when too many messages are waiting', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		queueLinkChanged({ deliver: () => false }, bridge.id, 'Steve');
		expect(error).toHaveBeenCalledOnce();
	});
});
