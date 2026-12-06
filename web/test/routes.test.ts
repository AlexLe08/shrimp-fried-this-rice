import { describe, expect, it } from 'vitest';
import { routeOf } from '../src/routes.ts';

describe('routeOf', () => {
	it('is the home page at /app, with or without the slash', () => {
		expect(routeOf('/app')).toEqual({ page: 'home' });
		expect(routeOf('/app/')).toEqual({ page: 'home' });
	});

	it("is a server's collection settings by its ID", () => {
		const route = { page: 'collection-settings', guildId: '123456789012345678' };
		expect(routeOf('/app/servers/123456789012345678/collection-settings')).toEqual(route);
		expect(routeOf('/app/servers/123456789012345678/collection-settings/')).toEqual(route);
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
