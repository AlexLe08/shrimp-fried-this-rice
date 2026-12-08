import { describe, expect, it, vi } from 'vitest';
import {
	followTarget,
	needsSettings,
	pendingBatch,
	saveMemberEntries,
	saveProblemText,
	savedText,
	takeOutMember,
	takenOutText,
	type SaveProblem,
} from '../src/moderation.ts';

const GUILD = '123456789012345678';
const items = [
	{ id: 11, name: 'Kirin', category: 'Trials' },
	{ id: 12, name: 'Ixion', category: 'Trials' },
	{ id: 13, name: 'Fox', category: 'Hunts' },
];

describe('followTarget', () => {
	it('keeps the place while the member is still there', () => {
		const target = { place: 1, joinedAt: 20 };

		expect(followTarget(target, [10, 20, 30])).toBe(target);
	});

	it('follows the member by when they joined once someone before them left', () => {
		expect(followTarget({ place: 1, joinedAt: 20 }, [20, 30])).toEqual({ place: 0, joinedAt: 20 });
	});

	it('gives null once the member has left the collection', () => {
		expect(followTarget({ place: 1, joinedAt: 20 }, [10, 30])).toBeNull();
	});
});

describe('pendingBatch', () => {
	it("names only the changes that differ from what the member has now, in the items' order", () => {
		const pending = new Map([
			[13, true],
			[11, false],
			[12, true],
		]);

		// Ixion was ticked meanwhile, by a command: it's no change any more.
		expect(pendingBatch(items, [true, true, false], pending)).toEqual({ obtained: [13], missing: [11] });
	});

	it('leaves out an item deleted since the change was made', () => {
		expect(pendingBatch(items.slice(0, 2), [false, false], new Map([[13, true]]))).toEqual({
			obtained: [],
			missing: [],
		});
	});
});

describe('saveMemberEntries', () => {
	const answer = (status: number, body: unknown) =>
		vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

	it('posts the member and the batch as JSON, and reads what the bot made of it', async () => {
		const fetchFn = answer(200, { changed: 2, skipped: 0, told: true });

		const result = await saveMemberEntries(
			GUILD,
			7,
			{ place: 1, joinedAt: 20 },
			{ obtained: [11], missing: [12] },
			fetchFn,
		);

		expect(result).toEqual({ ok: true, value: { changed: 2, skipped: 0, told: true } });
		const [url, init] = fetchFn.mock.calls[0]!;
		expect(url).toBe(`/api/servers/${GUILD}/collections/7/members/entries`);
		expect(init?.method).toBe('POST');
		expect(JSON.parse(init?.body as string)).toEqual({
			member: { place: 1, joinedAt: 20 },
			obtained: [11],
			missing: [12],
		});
	});

	it.each<[number, unknown, SaveProblem]>([
		[401, { error: 'signed-out' }, 'signed-out'],
		[404, { error: 'not-found' }, 'not-found'],
		[429, { error: 'too-many-requests' }, 'too-many-requests'],
		[403, { error: 'not-moderator' }, 'not-moderator'],
		[409, { error: 'no-notices-channel' }, 'no-notices-channel'],
		[409, { error: 'member-cannot-see' }, 'member-cannot-see'],
		[503, { error: 'unavailable' }, 'unavailable'],
		[409, { error: 'something-new' }, 'failed'],
		[200, { changed: 1 }, 'failed'],
	])('reads a %i answer of %j as %s', async (status, body, problem) => {
		expect(
			await saveMemberEntries(
				GUILD,
				7,
				{ place: 0, joinedAt: 1 },
				{ obtained: [11], missing: [] },
				answer(status, body),
			),
		).toEqual({
			ok: false,
			problem,
		});
	});

	it("reads an answer that isn't the bot's JSON as the bot not answering", async () => {
		const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('<html>', { status: 502 })));

		expect(
			await saveMemberEntries(GUILD, 7, { place: 0, joinedAt: 1 }, { obtained: [11], missing: [] }, fetchFn),
		).toEqual({ ok: false, problem: 'unreachable' });
	});
});

describe('takeOutMember', () => {
	const answer = (status: number, body: unknown) =>
		vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

	it('posts the member as JSON, and reads what the bot made of it', async () => {
		const fetchFn = answer(200, { entries: 12, notice: 'left-server' });

		const result = await takeOutMember(GUILD, 7, { place: 1, joinedAt: 20 }, fetchFn);

		expect(result).toEqual({ ok: true, value: { entries: 12, notice: 'left-server' } });
		const [url, init] = fetchFn.mock.calls[0]!;
		expect(url).toBe(`/api/servers/${GUILD}/collections/7/members/remove`);
		expect(init?.method).toBe('POST');
		expect(JSON.parse(init?.body as string)).toEqual({ member: { place: 1, joinedAt: 20 } });
	});

	it.each<[number, unknown, SaveProblem]>([
		[409, { error: 'members-changed' }, 'members-changed'],
		[409, { error: 'bot-cannot-post' }, 'bot-cannot-post'],
		[200, { entries: 1, notice: 'maybe' }, 'failed'],
		[200, { changed: 1, skipped: 0, told: true }, 'failed'],
	])('reads a %i answer of %j as %s', async (status, body, problem) => {
		expect(await takeOutMember(GUILD, 7, { place: 0, joinedAt: 1 }, answer(status, body))).toEqual({
			ok: false,
			problem,
		});
	});
});

describe('the texts', () => {
	it('says whether the member was told, and what was skipped', () => {
		expect(savedText({ changed: 2, skipped: 0, told: true }, 'Bea')).toBe(
			"Saved, and Bea was told in the server's notices channel.",
		);
		expect(savedText({ changed: 1, skipped: 1, told: false }, 'Bea')).toBe(
			'Saved, but Discord refused the message telling Bea, so please let them know. An item was deleted from the collection meanwhile, so not saved.',
		);
		expect(savedText({ changed: 0, skipped: 0, told: false }, 'Bea')).toBe(
			"Nothing to save: Bea's entries were already so.",
		);
	});

	it('names the member in a refusal, and links the settings for those an admin fixes there', () => {
		expect(saveProblemText('member-left', 'Bea')).toBe('Bea has left the server, so nothing was saved.');
		expect(needsSettings('no-notices-channel')).toBe(true);
		expect(needsSettings('bot-cannot-post')).toBe(true);
		expect(needsSettings('members-changed')).toBe(false);
	});

	it('says whether a member taken out was told, or had left the server', () => {
		expect(takenOutText({ entries: 2, notice: 'sent' }, 'Bea')).toBe(
			"Took Bea out of the collection, and they were told in the server's notices channel.",
		);
		expect(takenOutText({ entries: 2, notice: 'refused' }, 'Bea')).toBe(
			'Took Bea out of the collection, but Discord refused the message telling them, so please let them know.',
		);
		expect(takenOutText({ entries: 0, notice: 'left-server' }, 'Bea')).toBe(
			"Took Bea out of the collection. They've left the server, so no one was told.",
		);
	});

	it('words a refused Take out as such, the Save as before', () => {
		expect(saveProblemText('members-changed', 'Bea', 'take-out')).toBe(
			"The collection's members changed since the page loaded, so no one was taken out. Look again, and take Bea out anew if needed.",
		);
		expect(saveProblemText('no-notices-channel', 'Bea', 'take-out')).toBe(
			'No one was taken out: this server has no notices channel, where the bot tells Bea of the change. An admin sets it on the server settings page.',
		);
		expect(saveProblemText('unreachable', 'Bea', 'take-out')).toBe(
			"The bot didn't answer, so no one was taken out. It may be restarting: try again in a moment.",
		);
		expect(saveProblemText('unreachable', 'Bea')).toBe(
			"The bot didn't answer, so nothing was saved. It may be restarting: Save again in a moment.",
		);
	});
});
