import { describe, expect, it } from 'vitest';
import { routeOf } from '../src/routes.ts';

describe('routeOf', () => {
	it('is the home page at /app, with or without the slash', () => {
		expect(routeOf('/app')).toEqual({ page: 'home' });
		expect(routeOf('/app/')).toEqual({ page: 'home' });
	});

	it("is a server's collections at the path who sees usernames had before decision 0029", () => {
		const route = { page: 'collections', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/collection-settings')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/collection-settings/')).toEqual(route);
	});

	it("is a server's automations by its ID", () => {
		const route = { page: 'automations', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/automations')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/automations/')).toEqual(route);
		expect(routeOf('/app/servers/abc/automations')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/automations/1')).toEqual({ page: 'not-found' });
	});

	it("is a server's FFXIV page by its ID", () => {
		const route = { page: 'ffxiv', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/ffxiv')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/ffxiv/')).toEqual(route);
		expect(routeOf('/app/servers/abc/ffxiv')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/ffxiv/lodestone')).toEqual({ page: 'not-found' });
	});

	it("is a server's reminders by its ID (P3)", () => {
		const route = { page: 'reminders', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/reminders')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/reminders/')).toEqual(route);
		expect(routeOf('/app/servers/abc/reminders')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/reminders/1')).toEqual({ page: 'not-found' });
	});

	it("is a member's Minecraft accounts by the server's ID (P4)", () => {
		const route = { page: 'minecraftAccounts', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/minecraft/accounts')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/minecraft/accounts/')).toEqual(route);
		expect(routeOf('/app/servers/abc/minecraft/accounts')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/minecraft/other')).toEqual({ page: 'not-found' });
	});

	it("is pairing a Minecraft server by the server's ID (P6)", () => {
		const route = { page: 'pairing', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/minecraft/new')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/minecraft/new/')).toEqual(route);
		expect(routeOf('/app/servers/abc/minecraft/new')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/minecraft/new/1')).toEqual({ page: 'not-found' });
	});

	it("is a Minecraft server's settings by the server's ID and the bridge's, in the bot's shape (P7)", () => {
		const path = '/app/servers/123456789012345678/minecraft/bridges/AbCdEfGhIjKlMnOpQr_-12';
		const route = { page: 'bridge', guildId: '123456789012345678', bridgeId: 'AbCdEfGhIjKlMnOpQr_-12' };
		expect(routeOf(path)).toEqual(route);
		expect(routeOf(`${path}/`)).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/minecraft/bridges/short')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/minecraft/bridges/..%2F..%2Fsettings1234')).toEqual({
			page: 'not-found',
		});
		expect(routeOf('/app/servers/123456789012345678/minecraft/bridges')).toEqual({ page: 'not-found' });
		expect(routeOf(`${path}/players`)).toEqual({ page: 'not-found' });
	});

	it("is a Minecraft server's regenerate and remove pages, under its settings' path (P9)", () => {
		const path = '/app/servers/123456789012345678/minecraft/bridges/AbCdEfGhIjKlMnOpQr_-12';
		const ids = { guildId: '123456789012345678', bridgeId: 'AbCdEfGhIjKlMnOpQr_-12' };
		expect(routeOf(`${path}/regenerate`)).toEqual({ page: 'regenerate', ...ids });
		expect(routeOf(`${path}/regenerate/`)).toEqual({ page: 'regenerate', ...ids });
		expect(routeOf(`${path}/remove`)).toEqual({ page: 'removeBridge', ...ids });
		expect(routeOf('/app/servers/123456789012345678/minecraft/bridges/short/remove')).toEqual({ page: 'not-found' });
		expect(routeOf(`${path}/remove/1`)).toEqual({ page: 'not-found' });
	});

	it("is a server's Minecraft servers by its ID (P5)", () => {
		const route = { page: 'minecraft', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/minecraft')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/minecraft/')).toEqual(route);
		expect(routeOf('/app/servers/abc/minecraft')).toEqual({ page: 'not-found' });
	});

	it("is a server's settings by its ID", () => {
		const route = { page: 'settings', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/settings')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/settings/')).toEqual(route);
		expect(routeOf('/app/servers/abc/settings')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/settings/more')).toEqual({ page: 'not-found' });
	});

	it("is a server's collections, and one collection by its number", () => {
		expect(routeOf('/app/servers/123456789012345678/collections')).toEqual({
			page: 'collections',
			guildId: '123456789012345678',
		});
		expect(routeOf('/app/servers/123456789012345678/collections/42/')).toEqual({
			page: 'collection',
			guildId: '123456789012345678',
			collectionId: 42,
		});
	});

	it("is a collection's catalog by its number (B8e)", () => {
		expect(routeOf('/app/servers/123456789012345678/collections/42/catalog')).toEqual({
			page: 'catalog',
			guildId: '123456789012345678',
			collectionId: 42,
		});
		expect(routeOf('/app/servers/123456789012345678/collections/abc/catalog')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/collections/42/catalog/more')).toEqual({ page: 'not-found' });
	});

	it("is not found for a collection that isn't a number the bot would read", () => {
		expect(routeOf('/app/servers/123456789012345678/collections/abc')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/collections/1.5')).toEqual({ page: 'not-found' });
		expect(routeOf(`/app/servers/123456789012345678/collections/${'9'.repeat(16)}`)).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123/collections/1')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/collections/1/more')).toEqual({ page: 'not-found' });
	});

	it('is not found for an ID that is not a Discord ID, as it goes into the API path', () => {
		expect(routeOf('/app/servers/abc/collection-settings')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/..%2F..%2Fhealth/collection-settings')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123/collection-settings')).toEqual({ page: 'not-found' });
	});

	it('is not found for any other path', () => {
		expect(routeOf('/')).toEqual({ page: 'not-found' });
		expect(routeOf('/apple')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678')).toEqual({ page: 'not-found' });
		expect(routeOf('/app/servers/123456789012345678/collection-settings/more')).toEqual({ page: 'not-found' });
	});
});
