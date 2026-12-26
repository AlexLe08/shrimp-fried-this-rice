import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import { DEFAULT_LENGTH_MS, readEventForm } from '../../../src/ffxiv/lodestone/eventForm.ts';
import type { LatestNews } from '../../../src/ffxiv/lodestone/source.ts';
import { recordDelivery, recordLatestNews } from '../../../src/ffxiv/lodestone/storage.ts';

// The form's values read as times (src/ffxiv/lodestone/eventForm.ts).

const NOW = Date.UTC(2026, 11, 13, 12);
const URL = 'https://na.finalfantasyxiv.com/lodestone/topics/detail/t1';
const TITLE = 'Starlight Celebration Begins December 17!';

function news(): LatestNews {
	const topic = { id: 't1', url: URL, title: TITLE, publishedAt: NOW };
	return { topics: [topic], notices: [], maintenance: [], updates: [], status: [], developers: [] };
}

const filled = {
	name: 'Starlight Celebration',
	start: '2026-12-17 01:00',
	end: '2027-01-06 23:59',
	zone: 'America/Los_Angeles',
};

beforeEach(() => {
	__resetForTests();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
	vi.spyOn(console, 'error').mockImplementation(() => {});
	recordLatestNews('na', news(), NOW);
	recordDelivery('g1', 'na', 't1', NOW, 'msg1');
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('readEventForm', () => {
	it('reads the times in the zone given, an end left blank an hour after the start', () => {
		expect(readEventForm(filled, NOW)).toEqual({
			name: 'Starlight Celebration',
			start: Date.UTC(2026, 11, 17, 9, 0),
			end: Date.UTC(2027, 0, 7, 7, 59),
			endDefaulted: false,
		});
		expect(readEventForm({ ...filled, end: ' ' }, NOW)).toEqual({
			name: 'Starlight Celebration',
			start: Date.UTC(2026, 11, 17, 9, 0),
			end: Date.UTC(2026, 11, 17, 9, 0) + DEFAULT_LENGTH_MS,
			endDefaulted: true,
		});
	});

	it.each([
		['no name', { ...filled, name: '  ' }, 'Give the event a name.'],
		['an unknown zone', { ...filled, zone: 'Pacific' }, /^"Pacific" isn't a time zone/],
		['a start it can’t read', { ...filled, start: 'Dec 17 1am' }, /^"Dec 17 1am" isn't a start/],
		['a start passed', { ...filled, start: '2026-12-01 01:00' }, 'That start has passed.'],
		['a start over a year away', { ...filled, start: '2028-01-01 01:00', end: '' }, /more than a year away/],
		['an end it can’t read', { ...filled, end: 'later' }, /^"later" isn't an end/],
		['an end before the start', { ...filled, end: '2026-12-16 01:00' }, 'The end must come after the start.'],
	])('refuses %s', (_, fields, problem) => {
		const answer = readEventForm(fields, NOW);
		expect(Array.isArray(answer)).toBe(true);
		expect(
			(answer as string[]).some((line) => (typeof problem === 'string' ? line === problem : problem.test(line))),
		).toBe(true);
	});
});
