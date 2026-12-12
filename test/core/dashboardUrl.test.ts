import { describe, expect, it } from 'vitest';
import { dashboardLink, dashboardOrigin } from '../../src/core/dashboardUrl.ts';

describe('dashboardOrigin', () => {
	it.each([
		['https://shrimp-fried-rice.alexle.dev', 'https://shrimp-fried-rice.alexle.dev'],
		['https://shrimp-fried-rice.alexle.dev/', 'https://shrimp-fried-rice.alexle.dev'],
		['http://localhost:8787', 'http://localhost:8787'],
		['http://127.0.0.1:8787', 'http://127.0.0.1:8787'],
	])('takes %s as %s', (url, origin) => {
		expect(dashboardOrigin(url)).toBe(origin);
	});

	it.each([
		undefined,
		'',
		'not a url',
		// Plain http away from this machine would send the session cookie unencrypted.
		'http://shrimp-fried-rice.alexle.dev',
		'https://shrimp-fried-rice.alexle.dev/app',
		'ftp://shrimp-fried-rice.alexle.dev',
	])('refuses %j', (url) => {
		expect(dashboardOrigin(url)).toBeNull();
	});
});

describe('dashboardLink', () => {
	it("links the page on the dashboard's origin, kept from previewing", () => {
		expect(dashboardLink('FFXIV page', '/app/servers/1/ffxiv', { DASHBOARD_URL: 'https://dash.example/' })).toBe(
			'[FFXIV page](<https://dash.example/app/servers/1/ffxiv>)',
		);
	});

	it('names the page without a link where the bot has no dashboard, or one set wrong', () => {
		expect(dashboardLink('FFXIV page', '/app/servers/1/ffxiv', {})).toBe('FFXIV page');
		expect(dashboardLink('FFXIV page', '/app/servers/1/ffxiv', { DASHBOARD_URL: 'http://dash.example' })).toBe(
			'FFXIV page',
		);
	});
});
