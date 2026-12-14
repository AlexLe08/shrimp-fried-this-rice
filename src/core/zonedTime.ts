// A date and time as someone types it in a form ("2026-12-17 01:00"), in a
// time zone they name, to epoch ms: Discord's forms have no date picker, and
// a time read in the bot's own zone (the VM's UTC) would be wrong for most.
// Node's Intl knows the IANA zones, so no library is needed.

/** Whether Intl knows the zone: an IANA name ("America/Los_Angeles") or "UTC". */
export function isTimeZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

// How far the zone is ahead of UTC at `at`, in ms.
function offsetAt(at: number, zone: string): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: zone,
		hourCycle: 'h23',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric',
		second: 'numeric',
	}).formatToParts(at);
	const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
	const asUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
	return asUtc - Math.floor(at / 1000) * 1000;
}

const PATTERN = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})[ T]+(\d{1,2}):(\d{2})\s*$/;

const DAY_MS = 24 * 60 * 60_000;

/**
 * `YYYY-MM-DD HH:MM` (24-hour) in `zone`, as epoch ms, or null for text
 * that isn't one, a date that doesn't exist, or an unknown zone. Around a
 * clock change, the same in every zone: a time the change skips is read
 * with the offset from before it, and one it repeats as its first.
 */
export function parseZonedTime(text: string, zone: string): number | null {
	const match = PATTERN.exec(text);
	if (!match || !isTimeZone(zone)) return null;
	const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
	if (month < 1 || month > 12 || hour > 23 || minute > 59) return null;
	const wall = Date.UTC(year, month - 1, day, hour, minute);
	// Rejects the 31st of a 30-day month, which Date.UTC rolls over.
	if (new Date(wall).getUTCDate() !== day) return null;
	// Clocks change at most once a day: the offsets a day either side are
	// the two the time could have. One that reads back as the same wall time
	// is right; both do in a repeated hour, neither in a skipped one.
	const before = offsetAt(wall - DAY_MS, zone);
	const after = offsetAt(wall + DAY_MS, zone);
	const fits = [wall - before, wall - after].filter((at) => offsetAt(at, zone) === wall - at);
	return fits.length > 0 ? Math.min(...fits) : wall - before;
}

/**
 * An instant as `YYYY-MM-DD HH:MM` (24-hour) in `zone`, as `parseZonedTime`
 * reads it back: so a form can open with an event's times already in it.
 */
export function formatZonedTime(at: number, zone: string): string {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: zone,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
	}).formatToParts(at);
	const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
	return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`;
}
