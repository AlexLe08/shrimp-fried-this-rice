import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	LOOKUP_WAIT_MS,
	MEMBER_IDS_PER_REQUEST,
	MEMBER_REQUESTS_PER_MINUTE,
	NAME_TTL_MS,
	createMemberNames,
	type MemberName,
	type NamesGuild,
} from '../../src/core/memberNames.ts';

const name = (displayName: string): MemberName => ({ displayName, user: { username: displayName.toLowerCase() } });

/**
 * A server whose members Discord knows (`inServer`, named `Name <id>`), and
 * the bot's cache (`cached`). `fetch` answers as Request Guild Members does,
 * leaving out ids not in the server, unless a test replaces it.
 */
function guild(id: string, inServer: string[], cached: Record<string, string> = {}) {
	const members = new Set(inServer);
	const fetch = vi.fn(async ({ user }: { user: string[]; time: number }) => {
		return new Map(user.filter((u) => members.has(u)).map((u) => [u, name(`Name ${u}`)]));
	});
	const cache = new Map(Object.entries(cached).map(([u, n]) => [u, name(n)]));
	return { id, members: { fetch, cache }, inServer: members } satisfies NamesGuild & { inServer: Set<string> };
}

const ids = (count: number, prefix = 'u') => Array.from({ length: count }, (_, i) => `${prefix}${i}`);

let time = 1_000_000;
const now = () => time;

beforeEach(() => {
	time = 1_000_000;
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('createMemberNames', () => {
	it('names members from Discord, and one Discord leaves out as gone even if the cache still has them', async () => {
		const g = guild('g1', ['a', 'b'], { left: 'Old name' });
		const names = createMemberNames(now);

		const memberOf = await names.lookup(g, ['a', 'b', 'left']);

		expect(memberOf('a')).toEqual(name('Name a'));
		expect(memberOf('left')).toBeUndefined();
		expect(g.members.fetch).toHaveBeenCalledWith({ user: ['a', 'b', 'left'], time: expect.any(Number) });
	});

	it(`asks at most ${MEMBER_IDS_PER_REQUEST} ids per request`, async () => {
		const all = ids(250);
		const g = guild('g1', all);

		const memberOf = await createMemberNames(now).lookup(g, all);

		expect(g.members.fetch.mock.calls.map(([options]) => options.user.length)).toEqual([100, 100, 50]);
		expect(memberOf('u249')).toEqual(name('Name u249'));
	});

	it('asks each id once, however often it is listed', async () => {
		const g = guild('g1', ['a']);

		await createMemberNames(now).lookup(g, ['a', 'a']);

		expect(g.members.fetch).toHaveBeenCalledWith({ user: ['a'], time: expect.any(Number) });
	});

	it('reuses an answer for its lifetime, then asks again, seeing a member who left since', async () => {
		const g = guild('g1', ['a']);
		const names = createMemberNames(now);
		await names.lookup(g, ['a']);

		time += NAME_TTL_MS - 1;
		await names.lookup(g, ['a']);
		expect(g.members.fetch).toHaveBeenCalledTimes(1);

		g.inServer.delete('a');
		time += 1;
		const memberOf = await names.lookup(g, ['a']);
		expect(g.members.fetch).toHaveBeenCalledTimes(2);
		expect(memberOf('a')).toBeUndefined();
	});

	it('keeps servers apart', async () => {
		const g1 = guild('g1', ['a']);
		const g2 = guild('g2', []);
		const names = createMemberNames(now);

		await names.lookup(g1, ['a']);
		const memberOf = await names.lookup(g2, ['a']);

		expect(g2.members.fetch).toHaveBeenCalledTimes(1);
		expect(memberOf('a')).toBeUndefined();
	});

	// A 3000-member collection needs 30 requests; past the budget the cache
	// names who it can, and the next minute asks for the rest.
	it(`sends at most ${MEMBER_REQUESTS_PER_MINUTE} requests a minute across servers, naming the rest from the cache`, async () => {
		const all = ids(3000);
		const g = guild('g1', all, { u2999: 'Cached' });
		const other = guild('g2', ['x']);
		const names = createMemberNames(now);

		const first = await names.lookup(g, all);
		expect(g.members.fetch).toHaveBeenCalledTimes(MEMBER_REQUESTS_PER_MINUTE);
		expect(first('u0')).toEqual(name('Name u0'));
		expect(first('u2999')).toEqual(name('Cached'));
		expect(first('u2998')).toBeUndefined();

		await names.lookup(other, ['x']);
		expect(other.members.fetch).not.toHaveBeenCalled();

		time += 60_000;
		const later = await names.lookup(g, all);
		expect(g.members.fetch).toHaveBeenCalledTimes(30);
		expect(later('u2999')).toEqual(name('Name u2999'));
	});

	it('shares one refresh between two lookups of a server at once', async () => {
		const g = guild('g1', ['a']);
		const names = createMemberNames(now);

		const [one, two] = await Promise.all([names.lookup(g, ['a']), names.lookup(g, ['a'])]);

		expect(g.members.fetch).toHaveBeenCalledTimes(1);
		expect(one('a')).toEqual(name('Name a'));
		expect(two('a')).toEqual(name('Name a'));
	});

	it('logs a failed request, names from the cache meanwhile, and asks again next time', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const g = guild('g1', ['a'], { a: 'Cached' });
		g.members.fetch.mockRejectedValueOnce(new Error('Members didn’t arrive in time.'));
		const names = createMemberNames(now);

		const first = await names.lookup(g, ['a']);
		expect(first('a')).toEqual(name('Cached'));
		const second = await names.lookup(g, ['a']);

		expect(second('a')).toEqual(name('Name a'));
		expect(error).toHaveBeenCalledTimes(1);
	});

	it('asks nothing while Discord says to wait after RATE_LIMITED', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const g = guild('g1', ['a']);
		g.members.fetch.mockRejectedValueOnce(
			Object.assign(new Error('rate limited'), { data: { opcode: 8, retry_after: 30 } }),
		);
		const names = createMemberNames(now);
		await names.lookup(g, ['a']);

		time += 29_999;
		await names.lookup(g, ['a']);
		expect(g.members.fetch).toHaveBeenCalledTimes(1);

		time += 1;
		await names.lookup(g, ['a']);
		expect(g.members.fetch).toHaveBeenCalledTimes(2);
	});

	it(`waits at most ${LOOKUP_WAIT_MS} ms, and a later lookup has what arrived meanwhile`, async () => {
		vi.useFakeTimers();
		const g = guild('g1', ['a'], { a: 'Cached' });
		let answer: (members: Map<string, MemberName>) => void = () => {};
		g.members.fetch.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
		const names = createMemberNames(now);

		const pending = names.lookup(g, ['a']);
		await vi.advanceTimersByTimeAsync(LOOKUP_WAIT_MS);
		const first = await pending;
		expect(first('a')).toEqual(name('Cached'));

		answer(new Map([['a', name('Fresh')]]));
		const second = await names.lookup(g, ['a']);
		expect(second('a')).toEqual(name('Fresh'));
		expect(g.members.fetch).toHaveBeenCalledTimes(1);
	});
});
