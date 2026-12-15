import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	AUTO_DEFAULT_LENGTH_MS,
	AUTO_MAX_AHEAD_MS,
	MAX_TEXT_LENGTH,
	autoEventWindow,
	readAnnouncementTimes,
	type TimesReading,
} from '../../../src/ffxiv/lodestone/announcementTimes.ts';
import { readFeed } from '../../../src/ffxiv/lodestone/lodestoneFeed.ts';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

function feed(name: string) {
	return readFeed(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));
}

const NA_TOPICS = feed('lodestone-atom-topics-na-2026-12-12.xml');
const EU_TOPICS = feed('lodestone-atom-topics-eu-2026-12-13.xml');
const NA_NEWS = feed('lodestone-atom-news-na-2026-12-12.xml');

function reading(entries: ReturnType<typeof feed>, title: string): TimesReading {
	const entry = entries.find((candidate) => candidate.title.startsWith(title));
	if (!entry) throw new Error(`no entry titled "${title}"`);
	return readAnnouncementTimes(entry.body);
}

const at = (iso: string) => Date.parse(iso);

describe('readAnnouncementTimes on real posts', () => {
	// The same posts in both regions, written each region's way ("Friday,
	// December 4, 2026 at 3:00 a.m. (PST)", "Friday, 4 December 2026 at
	// 11:00 (GMT) / 22:00 (AEDT)"), read as the same moments.
	describe.each([
		['NA', NA_TOPICS],
		['EU', EU_TOPICS],
	])('%s topics', (_region, topics) => {
		it('reads a broadcast given once, with its start only', () => {
			expect(reading(topics, 'Letter from the Producer LIVE Part XCIV Airs')).toEqual({
				times: { start: at('2026-12-04T11:00:00Z'), end: null },
			});
		});

		it("leaves out the post's edit note, which gives another time", () => {
			// "* Updated Wednesday, November 25, 2026 at 7:00 p.m. (PST)"
			expect(reading(topics, 'Letter from the Producer LIVE Part XCIV Set for')).toEqual({
				times: { start: at('2026-12-04T11:00:00Z'), end: null },
			});
		});

		it("reads a second zone's time for the same moment, across midnight", () => {
			// NA: "3:00 p.m. (PST) / 6:00 p.m. (EST)"; EU: "23:00 (GMT) / Thursday, 17 December 2026 at 10:00 (AEDT)".
			expect(reading(topics, 'Join us for Duty Commenced on')).toEqual({
				times: { start: at('2026-12-16T23:00:00Z'), end: null },
			});
		});

		it('reads a range, each end in its own zone (PST to PDT; GMT to GMT / BST / AEST)', () => {
			expect(reading(topics, 'FANTASIAN Neo Dimension Collaboration Items Return!')).toEqual({
				times: { start: at('2026-12-04T08:00:00Z'), end: at('2027-04-04T07:00:00Z') },
			});
		});

		it('reads "at around" and a zone without brackets (EU: "around 8:00 GMT / 19:00 AEDT")', () => {
			expect(reading(topics, 'New Optional Items Available!')).toEqual({
				times: { start: at('2026-11-16T08:00:00Z'), end: null },
			});
		});

		it('is unsure of two times that are not a range (a season ending, the next starting)', () => {
			expect(reading(topics, 'Crucible Rankings Season 1 Concludes Soon')).toEqual({ unsure: 'several-times' });
		});

		it('is unsure of a time written before its date (ticket sales in four zones)', () => {
			expect(reading(topics, 'Additional Eorzean Symphony World Tour')).toEqual({ unsure: 'stray-time' });
		});

		it('finds no times in a teaser, or in dates without a time', () => {
			expect(reading(topics, 'Starlight Celebration Begins')).toEqual({ unsure: 'no-times' });
			expect(reading(topics, 'Moogle Treasure Trove - The Second Hunt')).toEqual({ unsure: 'no-times' });
		});
	});

	it('reads no times from every topic it is unsure of, leaving each its button', () => {
		const read = NA_TOPICS.filter((entry) => 'times' in readAnnouncementTimes(entry.body)).map((entry) => entry.title);
		expect(read).toEqual([
			'Join us for Duty Commenced on December 16!',
			'FANTASIAN Neo Dimension Collaboration Items Return!',
			'Letter from the Producer LIVE Part XCIV Airs Friday, December 4!',
			'Letter from the Producer LIVE Part XCIV Set for December 4',
			'New Optional Items Available!',
		]);
	});

	it('reads the same posts in EU, leaving the rest their button', () => {
		const read = EU_TOPICS.filter((entry) => 'times' in readAnnouncementTimes(entry.body)).map((entry) => entry.title);
		expect(read).toEqual([
			'Join us for Duty Commenced on 16 December!',
			'FANTASIAN Neo Dimension Collaboration Items Return!',
			'Letter from the Producer LIVE Part XCIV Airs Friday, 4 December!',
			'Letter from the Producer LIVE Part XCIV Set for 4 December',
			'New Optional Items Available!',
		]);
	});

	it('leaves notices\' abbreviated dates alone ("Dec. 8, 2026 8:00 p.m. and … (PST)")', () => {
		expect(reading(NA_NEWS, 'Ceremony of Eternal Bonding Reservation Restrictions')).toEqual({ unsure: 'stray-time' });
	});
});

describe('readAnnouncementTimes rules', () => {
	const read = (text: string) => readAnnouncementTimes(text);

	it('reads 12 a.m. as midnight and 12 p.m. as noon, and capitals', () => {
		expect(read('Begins Tuesday, December 1, 2026 at 12:00 a.m. (PST).')).toEqual({
			times: { start: at('2026-12-01T08:00:00Z'), end: null },
		});
		expect(read('Begins Tuesday, December 1, 2026 at 12:00 PM PST.')).toEqual({
			times: { start: at('2026-12-01T20:00:00Z'), end: null },
		});
	});

	it('reads a range written "until"', () => {
		expect(read('Tuesday, 1 December 2026 at 8:00 (GMT) until Tuesday, 8 December 2026 at 8:00 (GMT)')).toEqual({
			times: { start: at('2026-12-01T08:00:00Z'), end: at('2026-12-08T08:00:00Z') },
		});
	});

	it('is unsure of a weekday that is not the date’s', () => {
		expect(read('Friday, December 1, 2026 at 3:00 a.m. (PST)')).toEqual({ unsure: 'wrong-weekday' });
	});

	it('is unsure of a date that does not exist, or a time that does not', () => {
		expect(read('February 30, 2027 at 3:00 a.m. (PST)')).toEqual({ unsure: 'no-such-date' });
		expect(read('February 3, 2027 at 13:00 p.m. (PST)')).toEqual({ unsure: 'no-such-time' });
		expect(read('February 3, 2027 at 24:00 (GMT)')).toEqual({ unsure: 'no-such-time' });
	});

	it('is unsure of a zone it does not know, or none', () => {
		expect(read('December 1, 2026 at 3:00 a.m. (CST)')).toEqual({ unsure: 'unknown-zone' });
		expect(read('December 1, 2026 at 3:00 a.m.')).toEqual({ unsure: 'time-without-zone' });
	});

	it('is unsure when the zones give different moments', () => {
		// As the EU summary of one post had it: 3:00 GMT is 14:00 AEDT, not 13:30.
		expect(read('Thursday, 26 November 2026 at 3:00 (GMT) / 13:30 (AEDT)')).toEqual({ unsure: 'zones-disagree' });
		expect(read('Wednesday, 16 December 2026 at 23:00 (GMT) / Thursday, 17 December 2026 at 11:00 (AEDT)')).toEqual({
			unsure: 'zones-disagree',
		});
	});

	it('is unsure of another date with a year than the times’ own', () => {
		expect(read('Begins December 1, 2026 at 3:00 a.m. (PST) and runs until January 5, 2027.')).toEqual({
			unsure: 'other-date',
		});
		// Its own day again, without the time, is fine.
		expect(read('Begins Tuesday, December 1, 2026 at 3:00 a.m. (PST).\nSee you on Tuesday, December 1, 2026!')).toEqual(
			{
				times: { start: at('2026-12-01T11:00:00Z'), end: null },
			},
		);
	});

	it('is unsure of two times on separate lines, even a day apart', () => {
		expect(
			read('Part one: December 1, 2026 at 3:00 a.m. (PST)\nPart two: December 2, 2026 at 3:00 a.m. (PST)'),
		).toEqual({
			unsure: 'several-times',
		});
	});

	it('reads no zone from a bare zone with an offset ("UTC+9", "GMT-8")', () => {
		expect(read('December 4, 2026 at 20:00 UTC+9')).toEqual({ unsure: 'time-without-zone' });
		expect(read('December 4, 2026 at 20:00 GMT-8')).toEqual({ unsure: 'time-without-zone' });
		expect(read('December 4, 2026 at 20:00 (UTC+9)')).toEqual({ unsure: 'time-without-zone' });
	});

	it('is unsure of a time that is only an end or a deadline', () => {
		expect(read('Available until Tuesday, January 5, 2027 at 7:59 a.m. (PST).')).toEqual({ unsure: 'end-only' });
		expect(read('Season 1 Ranking Period End Date\nMonday, November 30, 2026 at 8:59 p.m. (PST)')).toEqual({
			unsure: 'end-only',
		});
		// The same moment said as a start elsewhere is fine, as "New Optional Items" has it.
		expect(
			read(
				'Starting Monday, November 16, 2026 at around 12:00 a.m. (PST).\nAfter maintenance ends on Monday, November 16, 2026 at around 12:00 a.m. (PST).',
			),
		).toEqual({ times: { start: at('2026-11-16T08:00:00Z'), end: null } });
	});

	it("leaves out an edit note's own date, and is unsure of a note that says more", () => {
		const event = 'Friday, December 4, 2026 at 3:00 a.m. (PST)';
		const start = { times: { start: at('2026-12-04T11:00:00Z'), end: null } };
		expect(read(`${event}\n* Updated on Tuesday, December 1, 2026.`)).toEqual(start);
		expect(read(`${event}\nLast updated Tuesday, December 1, 2026 at 7:00 p.m. (PST)`)).toEqual(start);
		expect(
			read(`${event}\n* Updated Tuesday, December 1, 2026: moved to Saturday, December 5, 2026 at 3:00 a.m. (PST)`),
		).toEqual({ unsure: 'edit-note' });
		expect(read(`${event}\n* Updated Tuesday, December 1, 2026: the broadcast has moved.`)).toEqual({
			unsure: 'edit-note',
		});
	});

	it('is unsure of two ranges that disagree, and reads one said twice', () => {
		const a = 'Tuesday, December 1, 2026 at 3:00 a.m. (PST)';
		const b = 'Friday, December 4, 2026 at 3:00 a.m. (PST)';
		expect(read(`${a} to ${b}\n${b} to ${a}`)).toEqual({ unsure: 'several-times' });
		expect(read(`From ${a} to ${b}\n${a} to ${b}`)).toEqual({
			times: { start: at('2026-12-01T11:00:00Z'), end: at('2026-12-04T11:00:00Z') },
		});
	});

	it('is unsure of text longer than any post, and quick on the longest it reads (decision 0036)', () => {
		expect(read('x'.repeat(MAX_TEXT_LENGTH + 1))).toEqual({ unsure: 'too-long' });
		// One line packed with dates and times: the checks that look back or
		// across stay bounded, so even this, the worst it takes, is quick.
		const packed = 'until Tuesday, December 1, 2026 at 3:00 a.m. (PST) '.repeat(MAX_TEXT_LENGTH / 52);
		const started = performance.now();
		expect(read(packed.slice(0, MAX_TEXT_LENGTH))).toHaveProperty('unsure');
		expect(performance.now() - started).toBeLessThan(1000);
	});

	it('finds no times in no text', () => {
		expect(read('')).toEqual({ unsure: 'no-times' });
	});
});

describe('autoEventWindow', () => {
	const now = at('2026-12-01T00:00:00Z');

	it('makes an event an hour long from a start alone, and says so', () => {
		const start = now + 60_000;
		expect(autoEventWindow({ start, end: null }, now)).toEqual({
			start,
			end: start + AUTO_DEFAULT_LENGTH_MS,
			endDefaulted: true,
		});
	});

	it('keeps an end that comes after the start', () => {
		const start = now + 60_000;
		expect(autoEventWindow({ start, end: start + 1 }, now)).toEqual({ start, end: start + 1, endDefaulted: false });
	});

	it('refuses a start that has come, one past the horizon, and an end not after the start', () => {
		expect(autoEventWindow({ start: now, end: null }, now)).toEqual({ unsure: 'passed' });
		expect(autoEventWindow({ start: now + AUTO_MAX_AHEAD_MS + 1, end: null }, now)).toEqual({ unsure: 'too-far' });
		expect(autoEventWindow({ start: now + AUTO_MAX_AHEAD_MS, end: null }, now)).toMatchObject({ endDefaulted: true });
		expect(autoEventWindow({ start: now + 60_000, end: now + 60_000 }, now)).toEqual({ unsure: 'ends-first' });
	});
});
