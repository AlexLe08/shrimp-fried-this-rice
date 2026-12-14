import { describe, expect, it } from 'vitest';
import { formatZonedTime, isTimeZone, parseZonedTime } from '../../src/core/zonedTime.ts';

describe('parseZonedTime', () => {
	it('reads a time in a zone, its offset as it is on that day', () => {
		// Pacific time is UTC-8 in December and UTC-7 in July.
		expect(parseZonedTime('2026-12-17 01:00', 'America/Los_Angeles')).toBe(Date.UTC(2026, 11, 17, 9, 0));
		expect(parseZonedTime('2026-07-01 01:00', 'America/Los_Angeles')).toBe(Date.UTC(2026, 6, 1, 8, 0));
		expect(parseZonedTime('2026-12-17 15:30', 'Asia/Tokyo')).toBe(Date.UTC(2026, 11, 17, 6, 30));
		expect(parseZonedTime(' 2026-12-17T01:00 ', 'UTC')).toBe(Date.UTC(2026, 11, 17, 1, 0));
	});

	it('reads the hours either side of a clock change right', () => {
		// UK clocks went back at 02:00 BST on 2026-10-25, to 01:00 GMT.
		expect(parseZonedTime('2026-10-25 00:30', 'Europe/London')).toBe(Date.UTC(2026, 9, 24, 23, 30));
		expect(parseZonedTime('2026-10-25 03:00', 'Europe/London')).toBe(Date.UTC(2026, 9, 25, 3, 0));
		// US clocks went forward at 02:00 on 2026-03-08: 03:00 PDT is 10:00 UTC.
		expect(parseZonedTime('2026-03-08 03:00', 'America/Los_Angeles')).toBe(Date.UTC(2026, 2, 8, 10, 0));
	});

	it('reads a skipped time with the offset from before, and a repeated one as its first, whichever side of UTC', () => {
		// 02:30 doesn't exist on 2027-03-14 in Los Angeles: read as PST, 10:30 UTC.
		expect(parseZonedTime('2027-03-14 02:30', 'America/Los_Angeles')).toBe(Date.UTC(2027, 2, 14, 10, 30));
		// 01:30 doesn't exist on 2027-03-28 in London: read as GMT, 01:30 UTC.
		expect(parseZonedTime('2027-03-28 01:30', 'Europe/London')).toBe(Date.UTC(2027, 2, 28, 1, 30));
		// 01:30 comes twice on 2026-11-01 in Los Angeles: the first is PDT, 08:30 UTC.
		expect(parseZonedTime('2026-11-01 01:30', 'America/Los_Angeles')).toBe(Date.UTC(2026, 10, 1, 8, 30));
		// 01:30 comes twice on 2026-10-25 in London: the first is BST, 00:30 UTC.
		expect(parseZonedTime('2026-10-25 01:30', 'Europe/London')).toBe(Date.UTC(2026, 9, 25, 0, 30));
	});

	it.each([
		['not a date', 'tomorrow 1pm'],
		['a 12-hour time', '2026-12-17 1:00 am'],
		['no time', '2026-12-17'],
		['the 31st of a 30-day month', '2026-11-31 10:00'],
		['month 13', '2026-13-01 10:00'],
		['hour 24', '2026-12-17 24:00'],
	])('refuses %s', (_, text) => {
		expect(parseZonedTime(text, 'UTC')).toBeNull();
	});

	it('refuses an unknown zone', () => {
		expect(isTimeZone('Mars/Olympus')).toBe(false);
		expect(isTimeZone('Europe/London')).toBe(true);
		expect(parseZonedTime('2026-12-17 01:00', 'PST8PDT-nope')).toBeNull();
	});
});

describe('formatZonedTime', () => {
	it.each([
		[Date.UTC(2026, 11, 17, 9, 0), 'America/Los_Angeles', '2026-12-17 01:00'],
		[Date.UTC(2027, 6, 1, 23, 5), 'Europe/London', '2027-07-02 00:05'],
		[Date.UTC(2027, 0, 1, 0, 0), 'UTC', '2027-01-01 00:00'],
	])('writes %i in %s as parseZonedTime reads it back', (at, zone, text) => {
		expect(formatZonedTime(at, zone)).toBe(text);
		expect(parseZonedTime(text, zone)).toBe(at);
	});
});
