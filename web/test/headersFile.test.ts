import { describe, expect, it } from 'vitest';
import headersText from '../public/_headers?raw';
import { headersFor, parseHeaders } from '../headersFile.ts';

const rules = parseHeaders(headersText);
const GUILD = '123456789012345678';
const policy = (path: string) => headersFor(rules, path).get('content-security-policy');

/** A policy's directives by name, so two can be compared but for one. */
function directives(value: string | undefined): Map<string, string> {
	return new Map(
		(value ?? '').split(';').map((directive) => {
			const [name = '', ...sources] = directive.trim().split(/\s+/);
			return [name, sources.join(' ')];
		}),
	);
}

describe('public/_headers (decision 0038, item 6)', () => {
	it.each([`/app/servers/${GUILD}/minecraft/accounts`, `/app/servers/${GUILD}/minecraft/accounts/`])(
		"gives %s one policy, /app/*'s but for img-src, which adds Discord's CDN and mc-heads.net",
		(path) => {
			const accounts = directives(policy(path));
			const others = directives(policy(`/app/servers/${GUILD}/settings`));

			expect(policy(path)).not.toContain(',');
			expect(accounts.get('img-src')).toBe("'self' https://cdn.discordapp.com https://mc-heads.net");
			accounts.delete('img-src');
			others.delete('img-src');
			expect(accounts).toEqual(others);
		},
	);

	it.each([
		'/app',
		'/app/',
		`/app/servers/${GUILD}/settings`,
		`/app/servers/${GUILD}/minecraft`,
		`/app/servers/${GUILD}/minecraft/accounts/more`,
		`/app/servers/${GUILD}/reminders`,
	])("keeps images on %s to the dashboard's own", (path) => {
		expect(directives(policy(path)).get('img-src')).toBe("'self'");
	});

	it("keeps the accounts page's other headers, set once", () => {
		const headers = headersFor(rules, `/app/servers/${GUILD}/minecraft/accounts`);

		expect(headers.get('x-content-type-options')).toBe('nosniff');
		expect(headers.get('referrer-policy')).toBe('same-origin');
	});
});

describe('reading _headers as Cloudflare does', () => {
	it('applies rules in the byte order of their patterns, a later one removing what an earlier set', () => {
		const read = parseHeaders(
			['/a/:id/b', '  ! X-Policy', '  X-Policy: narrow', '', '/a/*', '  X-Policy: wide', '  X-Other: kept'].join('\n'),
		);

		expect(Object.fromEntries(headersFor(read, '/a/1/b'))).toEqual({ 'x-policy': 'narrow', 'x-other': 'kept' });
	});

	it('joins a header two rules set with a comma, and matches a placeholder within one segment', () => {
		const read = parseHeaders(['/a/*', '  X-Tag: one', '/a/:id', '  X-Tag: two'].join('\n'));

		expect(headersFor(read, '/a/1').get('x-tag')).toBe('one, two');
		expect(headersFor(read, '/a/1/2').get('x-tag')).toBe('one');
	});
});
