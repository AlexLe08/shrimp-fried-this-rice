// The times an announcement's body gives, for Track C's `auto` mode (C5):
// where the post states one time, or one range, plainly, the bot makes the
// event itself; anywhere else the post keeps its Create event button (C4).
// A wrong event costs members more than a button, so the reader answers only
// when nothing in the body could make it the wrong time, and says why not
// otherwise. English only, as the button's patterns (announcements.ts).
//
// Written from the NA and EU topics the bot saved (test/ffxiv/lodestone/
// fixtures): "Friday, December 4, 2026 at 3:00 a.m. (PST)", "Friday,
// 4 December 2026 at 11:00 (GMT) / 22:00 (AEDT)", "From … around 12:00 a.m.
// (PST) to Sunday, April 4, 2027 around 12:00 a.m. (PDT)".

const MONTHS = [
	'january',
	'february',
	'march',
	'april',
	'may',
	'june',
	'july',
	'august',
	'september',
	'october',
	'november',
	'december',
];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// The labels the posts use, as the fixed offsets they name: a post that
// writes PST in summer means PST, and the bot shouldn't second-guess it.
// CST is left out on purpose (China's or the US's), as is any other label:
// a time in an unknown zone makes the reader unsure.
const ZONE_OFFSET_MINUTES: Record<string, number> = {
	UTC: 0,
	GMT: 0,
	BST: 60,
	CET: 60,
	CEST: 120,
	EST: -300,
	EDT: -240,
	PST: -480,
	PDT: -420,
	ICT: 420,
	JST: 540,
	AEST: 600,
	AEDT: 660,
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const MONTH = `(${MONTHS.join('|')})`;
const WEEKDAY = `(?:(${WEEKDAYS.join('|')}),\\s+)?`;
// "December 4, 2026" (NA) or "4 December 2026" (EU), with the weekday
// before it or not. A date without a year isn't read: titles and prose
// ("Begins December 17!") write those, never the times themselves.
const DATE = new RegExp(
	`\\b${WEEKDAY}(?:${MONTH}\\s+(\\d{1,2}),\\s+(\\d{4})|(\\d{1,2})\\s+${MONTH}\\s+(\\d{4}))\\b`,
	'gi',
);
// "3:00 a.m. (PST)", "11:00 (GMT)", "8:00 GMT", "3 p.m.": the zone in
// brackets or not. Without a colon, only with a.m. or p.m., so a date's day
// isn't read as a time. A bare zone followed by an offset ("UTC+9") isn't
// taken as the plain zone: the time is then read as having none.
const TIME =
	/\b(\d{1,2})(?::(\d{2}))?(?:\s*([aApP])\.?[mM]\.?(?![a-zA-Z]))?(?:\s*\(([A-Za-z]{2,5})\)|\s+([A-Z]{2,5})\b(?![+\-−]\d))?/g;

// What may stand between a date and its time, between one zone's time and
// the next, and between a range's ends.
const DATE_TO_TIME = /^,?\s+(?:at\s+)?(?:around\s+)?$/i;
const ALTERNATE = /^\s*\/\s*$/;
const RANGE = /^\s*(?:to|until|through|till|–|—|-|~)\s*$/i;
// An edit note ("* Updated Wednesday, November 25, 2026 at 7:00 p.m.
// (PST)") is about the post, not the announcement: its own date is left
// out, and anything more on its line makes the reader unsure.
const EDIT_NOTE = /^\W*(?:last\s+|this\s+(?:post|page)\s+was\s+)?updated\b/i;
// A time that says when something ends or is due ("available until …",
// "ends on …"), or one under a heading saying so ("Season 1 Ranking Period
// End Date"), isn't a start: an event made at a deadline would be wrong.
const ENDS_BEFORE =
	/\b(?:until|through|till|by|ends?|ended|ending|deadline|closes?|closing|concludes?)\s+(?:on\s+)?(?:at\s+)?(?:around\s+)?$/i;
const END_HEADING = /\b(?:end|ends|ending|deadline|until|close|closes|closing)\b/i;
const HEADING_MAX = 60;
// How far before a date ENDS_BEFORE looks: its longest form, "concludes on at
// around ", 23 characters, with room.
const ENDS_BEFORE_REACH = 40;
// The longest text the reader takes: the longest body saved is about 8,800
// characters. Longer isn't a real post, and some checks here grow faster than
// the text (decision 0036), so the bot is unsure of it rather than slow.
export const MAX_TEXT_LENGTH = 50_000;

interface DateToken {
	kind: 'date';
	index: number;
	end: number;
	year: number;
	month: number;
	day: number;
}

interface TimeToken {
	kind: 'time';
	index: number;
	end: number;
	hour: number;
	minute: number;
	zone: string | null;
}

type Token = DateToken | TimeToken;

/** Why the body's times weren't read, for the log and the tests. */
export type UnsureReason =
	| 'no-times'
	| 'several-times'
	| 'stray-time'
	| 'time-without-zone'
	| 'unknown-zone'
	| 'other-date'
	| 'zones-disagree'
	| 'wrong-weekday'
	| 'no-such-date'
	| 'no-such-time'
	| 'end-only'
	| 'edit-note'
	| 'too-long';

/** One time or one range the body gives, in ms since the epoch; `end` null when it gives only a start. */
export interface AnnouncedTimes {
	start: number;
	end: number | null;
}

export type TimesReading = { times: AnnouncedTimes } | { unsure: UnsureReason };

class Unsure extends Error {
	readonly reason: UnsureReason;
	constructor(reason: UnsureReason) {
		super(reason);
		this.reason = reason;
	}
}

function dateTokens(line: string): DateToken[] {
	const tokens: DateToken[] = [];
	for (const match of line.matchAll(DATE)) {
		const [, weekday, usMonth, usDay, usYear, euDay, euMonth, euYear] = match;
		const year = Number(usYear ?? euYear);
		const month = MONTHS.indexOf((usMonth ?? euMonth ?? '').toLowerCase());
		const day = Number(usDay ?? euDay);
		const date = new Date(Date.UTC(year, month, day));
		// Date.UTC rolls February 30th over into March.
		if (date.getUTCMonth() !== month || date.getUTCDate() !== day) throw new Unsure('no-such-date');
		// A weekday that isn't the date's means one of them is a typo, and
		// the bot can't tell which.
		if (weekday && WEEKDAYS.indexOf(weekday.toLowerCase()) !== date.getUTCDay()) throw new Unsure('wrong-weekday');
		tokens.push({ kind: 'date', index: match.index, end: match.index + match[0].length, year, month, day });
	}
	return tokens;
}

function timeTokens(line: string, dates: readonly DateToken[]): TimeToken[] {
	const tokens: TimeToken[] = [];
	for (const match of line.matchAll(TIME)) {
		const [whole, hourText, minuteText, half, bracketed, bare] = match;
		if (minuteText === undefined && half === undefined) continue;
		// A date's own digits ("4 December 2026") aren't a time.
		if (dates.some((date) => match.index >= date.index && match.index < date.end)) continue;
		let hour = Number(hourText);
		const minute = Number(minuteText ?? 0);
		if (minute > 59) throw new Unsure('no-such-time');
		if (half) {
			if (hour < 1 || hour > 12) throw new Unsure('no-such-time');
			hour = (hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0);
		} else if (hour > 23) throw new Unsure('no-such-time');
		const zone = (bracketed ?? bare)?.toUpperCase() ?? null;
		tokens.push({ kind: 'time', index: match.index, end: match.index + whole.length, hour, minute, zone });
	}
	return tokens;
}

function instant(date: DateToken, time: TimeToken): number {
	if (time.zone === null) throw new Unsure('time-without-zone');
	const offset = ZONE_OFFSET_MINUTES[time.zone];
	if (offset === undefined) throw new Unsure('unknown-zone');
	return Date.UTC(date.year, date.month, date.day, time.hour, time.minute) - offset * MINUTE_MS;
}

interface Mention {
	at: number;
	/** Where in the line it starts and ends, to read what's between two. */
	index: number;
	end: number;
	dates: DateToken[];
	/** Said to be when something ends or is due, so never a start on its own. */
	endish: boolean;
}

// A date and its time, then any more zones' times for the same moment, each
// with its own date or not ("11:00 (GMT) / 22:00 (AEDT)"). Every one must
// be the same moment, or a typo makes the bot unsure which is meant.
function mentionsIn(line: string): { mentions: Mention[]; dates: DateToken[]; times: TimeToken[] } {
	const dates = dateTokens(line);
	const times = timeTokens(line, dates);
	const tokens: Token[] = [...dates, ...times].sort((a, b) => a.index - b.index);
	const between = (a: Token, b: Token) => line.slice(a.end, b.index);
	const used = new Set<Token>();
	const mentions: Mention[] = [];
	let i = 0;
	while (i < tokens.length) {
		const date = tokens[i];
		const time = tokens[i + 1];
		if (date?.kind !== 'date' || time?.kind !== 'time' || !DATE_TO_TIME.test(between(date, time))) {
			i++;
			continue;
		}
		const mention: Mention = {
			at: instant(date, time),
			index: date.index,
			end: time.end,
			dates: [date],
			// The few words before the date are enough, and testing the whole
			// line before each date would take quadratic time on a long one.
			endish: ENDS_BEFORE.test(line.slice(Math.max(0, date.index - ENDS_BEFORE_REACH), date.index)),
		};
		used.add(date).add(time);
		i += 2;
		let last: Token = time;
		for (;;) {
			const next = tokens[i];
			if (!next || !ALTERNATE.test(between(last, next))) break;
			if (next.kind === 'time') {
				const at = instant(date, next);
				// Its date is the first's, written or not: a zone across
				// midnight is a day either side ("3:00 p.m. (PST) / 6:00 p.m. (EST)").
				if (![0, DAY_MS, -DAY_MS].includes(at - mention.at)) throw new Unsure('zones-disagree');
				used.add(next);
				last = next;
				i += 1;
				continue;
			}
			const nextTime = tokens[i + 1];
			if (nextTime?.kind !== 'time' || !DATE_TO_TIME.test(between(next, nextTime))) break;
			if (instant(next, nextTime) !== mention.at) throw new Unsure('zones-disagree');
			used.add(next).add(nextTime);
			mention.dates.push(next);
			last = nextTime;
			i += 2;
		}
		mention.end = last.end;
		mentions.push(mention);
	}
	// A time the reader couldn't tie to a date ("Tickets sales begin
	// 12:00 p.m. (ICT), December 17, 2026") may be the one that matters.
	if (times.some((time) => !used.has(time))) throw new Unsure('stray-time');
	return { mentions, dates: dates.filter((date) => !used.has(date)), times };
}

const dayOf = (date: DateToken) => `${date.year}-${date.month}-${date.day}`;

// An edit note's own date (and time) is left out; a note that says more
// ("Updated …: the broadcast has moved to …") may be the change itself,
// so the bot can't tell which time stands.
function editNote(line: string, found: { mentions: Mention[]; dates: DateToken[] }): void {
	const own = [...found.mentions, ...found.dates];
	if (own.length > 1) throw new Unsure('edit-note');
	const [first] = own;
	if (first && /\w/.test(line.slice(first.end))) throw new Unsure('edit-note');
}

/**
 * The time, or the range, the announcement's text gives, or why the bot
 * shouldn't trust its reading: no time, more than one, a time it can't tie
 * to a date or a known zone, zones that disagree, a weekday that isn't the
 * date's, or another date (with a year) than the times'. Pure.
 */
export function readAnnouncementTimes(text: string): TimesReading {
	if (text.length > MAX_TEXT_LENGTH) return { unsure: 'too-long' };
	try {
		const mentions: Mention[] = [];
		const otherDates: DateToken[] = [];
		const ranges: [Mention, Mention][] = [];
		let previous = '';
		for (const line of text.split('\n')) {
			const found = mentionsIn(line);
			if (EDIT_NOTE.test(line)) {
				editNote(line, found);
				continue;
			}
			const heading = previous.length <= HEADING_MAX && END_HEADING.test(previous);
			found.mentions.forEach((mention, i) => {
				if (i === 0 && heading && !/\w/.test(line.slice(0, mention.index))) mention.endish = true;
				const before = found.mentions[i - 1];
				if (before && RANGE.test(line.slice(before.end, mention.index))) ranges.push([before, mention]);
			});
			mentions.push(...found.mentions);
			otherDates.push(...found.dates);
			previous = line;
		}
		if (mentions.length === 0) return { unsure: 'no-times' };
		// A date with no time ("the event runs until January 5, 2027") may
		// be the end, or another event: unless it's a time's own day.
		const days = new Set(mentions.flatMap((mention) => mention.dates.map(dayOf)));
		if (otherDates.some((date) => !days.has(dayOf(date)))) return { unsure: 'other-date' };
		// A start must be said to be one somewhere, not only as an end.
		const startable = (at: number) => mentions.some((mention) => mention.at === at && !mention.endish);
		const distinct = [...new Set(mentions.map((mention) => mention.at))];
		if (distinct.length === 1) {
			const start = distinct[0] as number;
			return startable(start) ? { times: { start, end: null } } : { unsure: 'end-only' };
		}
		const [range, ...more] = ranges;
		// Two ranges that disagree ("A to B", then "B to A") leave the bot unsure which.
		if (distinct.length !== 2 || !range || more.some(([a, b]) => a.at !== range[0].at || b.at !== range[1].at)) {
			return { unsure: 'several-times' };
		}
		const [start, end] = range;
		return startable(start.at) ? { times: { start: start.at, end: end.at } } : { unsure: 'end-only' };
	} catch (error) {
		if (error instanceof Unsure) return { unsure: error.reason };
		throw error;
	}
}

// Track C's sane horizon for an event the bot makes on its own: a season
// announced a few weeks ahead fits; a date further off is more likely a
// misreading, or a ticket sale, than the start of the thing announced.
export const AUTO_MAX_AHEAD_MS = 120 * DAY_MS;
// Discord needs an end for an event outside a channel, and many posts give
// only a start: the event lasts an hour, and says so (as the button's form).
export const AUTO_DEFAULT_LENGTH_MS = 60 * MINUTE_MS;

export type AutoWindow =
	{ start: number; end: number; endDefaulted: boolean } | { unsure: 'passed' | 'too-far' | 'ends-first' };

/** Whether the times read make an event now: a start to come within the horizon, and an end after it. Pure. */
export function autoEventWindow(times: AnnouncedTimes, now: number): AutoWindow {
	if (times.start <= now) return { unsure: 'passed' };
	if (times.start > now + AUTO_MAX_AHEAD_MS) return { unsure: 'too-far' };
	if (times.end !== null && times.end <= times.start) return { unsure: 'ends-first' };
	return {
		start: times.start,
		end: times.end ?? times.start + AUTO_DEFAULT_LENGTH_MS,
		endDefaulted: times.end === null,
	};
}
