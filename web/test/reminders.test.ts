import { describe, expect, it, vi } from 'vitest';
import { fromNowText, intervalText, loadReminders, type Reminder } from '../src/reminders.ts';

const GUILD = '123456789012345678';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const answering = (response: Response) => vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch;

const WATER: Reminder = {
	label: 'water',
	channel: { id: 'c1', name: 'general' },
	intervalMinutes: 60,
	message: 'Drink water',
	embed: true,
	state: { kind: 'scheduled', at: 3_600_000 },
};

describe('loadReminders', () => {
	it("asks for the server's reminders, uncached, and gives them", async () => {
		const answer = { masterEnabled: true, max: 20, now: 0, reminders: [WATER] };
		const fetchFn = answering(json(200, answer));

		expect(await loadReminders(GUILD, fetchFn)).toEqual({ ok: true, value: answer });
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/reminders`, { cache: 'no-store' });
	});

	it('takes a channel the bot cannot see, with no name, and every state', async () => {
		const reminders: Reminder[] = [
			{ ...WATER, label: 'a', channel: { id: 'c9', name: null }, state: { kind: 'paused' } },
			{ ...WATER, label: 'b', state: { kind: 'disabled' } },
			{ ...WATER, label: 'c', state: { kind: 'due' } },
			{ ...WATER, label: 'd', state: { kind: 'snoozed', at: 5 } },
		];
		const answer = { masterEnabled: false, max: 20, now: 0, reminders };

		expect(await loadReminders(GUILD, answering(json(200, answer)))).toEqual({ ok: true, value: answer });
	});

	it.each([
		['no master toggle', { max: 20, now: 0, reminders: [] }],
		['no clock', { masterEnabled: true, max: 20, reminders: [] }],
		[
			'a state it does not know',
			{ masterEnabled: true, max: 20, now: 0, reminders: [{ ...WATER, state: { kind: 'later' } }] },
		],
		[
			'a scheduled state without its time',
			{ masterEnabled: true, max: 20, now: 0, reminders: [{ ...WATER, state: { kind: 'scheduled' } }] },
		],
		[
			'a reminder without its channel',
			{ masterEnabled: true, max: 20, now: 0, reminders: [{ ...WATER, channel: undefined }] },
		],
	])('fails on an answer with %s', async (_case, answer) => {
		expect(await loadReminders(GUILD, answering(json(200, answer)))).toEqual({ ok: false, problem: 'failed' });
	});

	it('is not-found on a 404, as for a member who is not an admin', async () => {
		expect(await loadReminders(GUILD, answering(json(404, { error: 'not-found' })))).toEqual({
			ok: false,
			problem: 'not-found',
		});
	});
});

describe('the wording', () => {
	it.each([
		[60, '1 hour'],
		[1440, '24 hours'],
		[5, '5 minutes'],
		[90, '90 minutes'],
	])('words an interval of %i minutes as "%s"', (minutes, words) => {
		expect(intervalText(minutes)).toBe(words);
	});

	// Only a snooze (up to a week) runs past a day.
	it.each([
		[20_000, 'in under a minute'],
		[60_000, 'in 1 minute'],
		[60 * 60_000, 'in 60 minutes'],
		[119.5 * 60_000, 'in 2 hours'],
		[36 * 60 * 60_000, 'in 36 hours'],
		[3 * 24 * 60 * 60_000, 'in 3 days'],
	])('words a time %i ms ahead as "%s"', (ahead, words) => {
		expect(fromNowText(1_000_000 + ahead, 1_000_000)).toBe(words);
	});
});
