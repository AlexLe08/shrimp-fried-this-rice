import { RESTJSONErrorCodes } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	USER_REQUESTS_PER_MINUTE,
	USERNAME_TTL_MS,
	createUsernames,
	type UsersClient,
} from '../../src/core/usernames.ts';

const unknownUser = () => Object.assign(new Error('Unknown User'), { code: RESTJSONErrorCodes.UnknownUser });

/** Get User: `user-<id>` for an id in `accounts`, Unknown User for any other. */
function client(accounts: string[]) {
	const known = new Set(accounts);
	const fetch = vi.fn<UsersClient['users']['fetch']>(async (id) => {
		if (!known.has(id)) throw unknownUser();
		return { username: `user-${id}` };
	});
	return { users: { fetch } } satisfies UsersClient;
}

const ids = (count: number) => Array.from({ length: count }, (_, i) => `u${i}`);
const WAIT = 1_500;

let time = 1_000_000;
const now = () => time;

beforeEach(() => {
	time = 1_000_000;
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('createUsernames', () => {
	it("gives usernames from Discord, asked by id without filling the bot's cache", async () => {
		const c = client(['a', 'b']);

		const usernameOf = await createUsernames(c, now).lookup(['a', 'b'], WAIT);

		expect(usernameOf('a')).toBe('user-a');
		expect(usernameOf('b')).toBe('user-b');
		expect(c.users.fetch).toHaveBeenCalledWith('a', { cache: false, force: false });
	});

	it('asks once for an id given twice', async () => {
		const c = client(['a']);

		await createUsernames(c, now).lookup(['a', 'a'], WAIT);

		expect(c.users.fetch).toHaveBeenCalledOnce();
	});

	it('keeps an answer for an hour, then asks again', async () => {
		const c = client(['a']);
		const usernames = createUsernames(c, now);
		await usernames.lookup(['a'], WAIT);

		time += USERNAME_TTL_MS - 1;
		expect((await usernames.lookup(['a'], WAIT))('a')).toBe('user-a');
		expect(c.users.fetch).toHaveBeenCalledOnce();

		time += 1;
		await usernames.lookup(['a'], WAIT);
		expect(c.users.fetch).toHaveBeenCalledTimes(2);
	});

	it('gives none for an account Discord says is gone, and keeps that answer too', async () => {
		const c = client([]);
		const usernames = createUsernames(c, now);

		expect((await usernames.lookup(['deleted'], WAIT))('deleted')).toBeUndefined();
		await usernames.lookup(['deleted'], WAIT);

		expect(c.users.fetch).toHaveBeenCalledOnce();
	});

	it('logs any other failure without keeping it, so the next lookup asks again', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const c = client(['a']);
		c.users.fetch.mockRejectedValueOnce(Object.assign(new Error('Service Unavailable'), { status: 503 }));
		const usernames = createUsernames(c, now);

		expect((await usernames.lookup(['a'], WAIT))('a')).toBeUndefined();
		expect(error).toHaveBeenCalledWith(expect.stringContaining('503'));

		expect((await usernames.lookup(['a'], WAIT))('a')).toBe('user-a');
	});

	it(`asks at most ${USER_REQUESTS_PER_MINUTE} a minute across all lookups, the rest the next minute`, async () => {
		const all = ids(USER_REQUESTS_PER_MINUTE + 5);
		const c = client(all);
		const usernames = createUsernames(c, now);

		const first = await usernames.lookup(all, WAIT);
		expect(c.users.fetch).toHaveBeenCalledTimes(USER_REQUESTS_PER_MINUTE);
		expect(all.filter((id) => first(id) === undefined)).toHaveLength(5);

		await usernames.lookup(all, WAIT);
		expect(c.users.fetch).toHaveBeenCalledTimes(USER_REQUESTS_PER_MINUTE);

		time += 60_000;
		const later = await usernames.lookup(all, WAIT);
		expect(c.users.fetch).toHaveBeenCalledTimes(USER_REQUESTS_PER_MINUTE + 5);
		expect(all.every((id) => later(id) === `user-${id}`)).toBe(true);
	});

	it('waits at most the time given; a late answer is there for the next lookup, asked once', async () => {
		vi.useFakeTimers();
		const c = client(['slow']);
		let answer: (value: { username: string }) => void = () => {};
		c.users.fetch.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
		const usernames = createUsernames(c, now);

		const lookup = usernames.lookup(['slow'], WAIT);
		await vi.advanceTimersByTimeAsync(WAIT);
		expect((await lookup)('slow')).toBeUndefined();

		// A second view while it's still under way shares the request.
		const second = usernames.lookup(['slow'], WAIT);
		answer({ username: 'user-slow' });
		expect((await second)('slow')).toBe('user-slow');
		expect(c.users.fetch).toHaveBeenCalledOnce();
	});

	it("doesn't wait when no time is left, but still asks, for the next lookup", async () => {
		const c = client(['a']);
		let answer: (value: { username: string }) => void = () => {};
		c.users.fetch.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
		const usernames = createUsernames(c, now);

		expect((await usernames.lookup(['a'], 0))('a')).toBeUndefined();
		expect(c.users.fetch).toHaveBeenCalledOnce();

		answer({ username: 'user-a' });
		await vi.waitFor(async () => expect((await usernames.lookup(['a'], 0))('a')).toBe('user-a'));
		expect(c.users.fetch).toHaveBeenCalledOnce();
	});

	it('gives none without a client', async () => {
		expect((await createUsernames(null, now).lookup(['a'], WAIT))('a')).toBeUndefined();
	});
});
