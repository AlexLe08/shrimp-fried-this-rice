import { describe, expect, it, vi } from 'vitest';
import type { PictureLookup } from '../../../src/minecraft/bridge/botClient.ts';
import {
	LINKED_PICTURE_TTL_MS,
	RETRY_AFTER_MS,
	createLinkedPictures,
} from '../../../src/minecraft/bridge/linkedPictures.ts';

const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const OTHER = '853c80ef-3c37-49fd-aa49-938b674adae6';
const OFFLINE = 'b50ad385-829d-3141-a216-7e7d7539ba7f';
const PICTURE = 'https://cdn.discordapp.com/avatars/u1/abc.png?size=128';

/** A lookUp whose answers the test gives one at a time. */
function setup() {
	let time = 0;
	const pending: { join: { player: string; uuid: string }; answer: (lookup: PictureLookup) => void }[] = [];
	const lookUp = vi.fn(
		(join: { player: string; uuid: string }) =>
			new Promise<PictureLookup>((answer) => {
				pending.push({ join, answer });
			}),
	);
	const log = vi.fn();
	const pictures = createLinkedPictures({ lookUp, now: () => time, log });
	async function answer(lookup: PictureLookup) {
		const next = pending.shift();
		if (!next) throw new Error('nothing was asked');
		next.answer(lookup);
		// Lets the answer's handlers run.
		await new Promise((resolve) => setImmediate(resolve));
	}
	return {
		pictures,
		lookUp,
		log,
		answer,
		pending,
		pass: (ms: number) => {
			time += ms;
		},
	};
}

describe('createLinkedPictures', () => {
	it("asks at login, and gives the bot's answer for that player's chat", async () => {
		const { pictures, lookUp, answer } = setup();

		pictures.loggedIn('Steve', STEVE);
		expect(lookUp).toHaveBeenCalledWith({ player: 'Steve', uuid: STEVE });
		// Before the answer, the bridge's own picture.
		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
		await answer({ kind: 'answered', url: PICTURE });

		expect(pictures.forChat('steve', STEVE)).toBe(PICTURE);
		// A chat while it was asking didn't ask again.
		expect(lookUp).toHaveBeenCalledOnce();
	});

	it('gives nothing for a null answer, without asking again at each chat', async () => {
		const { pictures, lookUp, answer } = setup();
		pictures.loggedIn('Steve', STEVE);
		await answer({ kind: 'answered', url: null });

		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
		expect(lookUp).toHaveBeenCalledOnce();
	});

	it('uses an answer only for the UUID it was asked with', async () => {
		const { pictures, lookUp, answer } = setup();
		pictures.loggedIn('Steve', STEVE);
		await answer({ kind: 'answered', url: PICTURE });

		// Another account under the name: its own ask, and nothing until answered.
		expect(pictures.forChat('Steve', OTHER)).toBeUndefined();
		expect(lookUp).toHaveBeenLastCalledWith({ player: 'Steve', uuid: OTHER });
		expect(pictures.forChat('Steve', undefined)).toBeUndefined();
	});

	it('never asks for an account that isn’t Mojang’s, or a chat without a UUID', () => {
		const { pictures, lookUp } = setup();

		pictures.loggedIn('Steve', OFFLINE);
		expect(pictures.forChat('Steve', OFFLINE)).toBeUndefined();
		expect(pictures.forChat('Alex', undefined)).toBeUndefined();

		expect(lookUp).not.toHaveBeenCalled();
	});

	it("asks at a player's chat when it never saw them log in, as when they were on before the helper started", async () => {
		const { pictures, lookUp, answer } = setup();

		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
		expect(lookUp).toHaveBeenCalledWith({ player: 'Steve', uuid: STEVE });
		await answer({ kind: 'answered', url: PICTURE });

		expect(pictures.forChat('Steve', STEVE)).toBe(PICTURE);
	});

	it('asks again after an hour, keeping the last answer meanwhile', async () => {
		const { pictures, lookUp, answer, pass } = setup();
		pictures.loggedIn('Steve', STEVE);
		await answer({ kind: 'answered', url: PICTURE });

		pass(LINKED_PICTURE_TTL_MS - 1);
		expect(pictures.forChat('Steve', STEVE)).toBe(PICTURE);
		expect(lookUp).toHaveBeenCalledOnce();
		pass(1);
		expect(pictures.forChat('Steve', STEVE)).toBe(PICTURE);
		expect(lookUp).toHaveBeenCalledTimes(2);
		await answer({ kind: 'answered', url: null });

		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
	});

	it('after no answer, asks again at a chat only a minute on, so a bot that’s down isn’t asked at every line', async () => {
		const { pictures, lookUp, answer, pass } = setup();
		pictures.loggedIn('Steve', STEVE);
		await answer({ kind: 'no-answer' });

		pictures.forChat('Steve', STEVE);
		pass(RETRY_AFTER_MS - 1);
		pictures.forChat('Steve', STEVE);
		expect(lookUp).toHaveBeenCalledOnce();
		pass(1);
		pictures.forChat('Steve', STEVE);
		expect(lookUp).toHaveBeenCalledTimes(2);
	});

	it('logs a lookUp that throws, counting it as no answer, never rejecting', async () => {
		const { pictures, lookUp, log } = setup();
		lookUp.mockRejectedValueOnce(new Error('boom'));

		pictures.loggedIn('Steve', STEVE);
		await new Promise((resolve) => setImmediate(resolve));

		expect(log).toHaveBeenCalledWith(expect.stringContaining("asking for Steve's picture failed"));
		pictures.forChat('Steve', STEVE);
		expect(lookUp).toHaveBeenCalledOnce();
	});

	it('forgets a changed name and asks again, dropping the answer to the ask before', async () => {
		const { pictures, lookUp, answer, pending } = setup();
		pictures.loggedIn('Steve', STEVE);
		await answer({ kind: 'answered', url: PICTURE });

		pictures.changed('STEVE', STEVE);
		expect(lookUp).toHaveBeenCalledTimes(2);
		// Forgotten at once, and a chat meanwhile doesn't ask a third time.
		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
		expect(lookUp).toHaveBeenCalledTimes(2);

		// Changed again while that ask is under way: the newer ask's answer must win.
		pictures.changed('Steve', STEVE);
		expect(pending).toHaveLength(2);
		await answer({ kind: 'answered', url: PICTURE });
		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
		await answer({ kind: 'answered', url: null });
		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
		expect(lookUp).toHaveBeenCalledTimes(3);
	});

	it('only forgets a changed name whose UUID it doesn’t know', () => {
		const { pictures, lookUp } = setup();

		pictures.changed('Steve', undefined);
		pictures.changed('Steve', OFFLINE);

		expect(lookUp).not.toHaveBeenCalled();
	});

	it('forgets everything for a new run of the server, dropping answers still on the way', async () => {
		const { pictures, answer } = setup();
		pictures.loggedIn('Steve', STEVE);
		await answer({ kind: 'answered', url: PICTURE });
		pictures.loggedIn('Alex', OTHER);

		pictures.clear();
		await answer({ kind: 'answered', url: PICTURE });

		expect(pictures.forChat('Steve', STEVE)).toBeUndefined();
		expect(pictures.forChat('Alex', OTHER)).toBeUndefined();
	});
});
