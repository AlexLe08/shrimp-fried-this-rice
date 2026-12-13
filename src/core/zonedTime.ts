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

/**
 * `YYYY-MM-DD HH:MM` (24-hour) in `zone`, as epoch ms, or null for text
 * that isn't one, a date that doesn't exist, or an unknown zone. A time a
 * clock change skips is read with the offset from before the change.
 */
export function parseZonedTime(text: string, zone: string): number | null {
	const match = PATTERN.exec(text);
	if (!match || !isTimeZone(zone)) return null;
	const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
	if (month < 1 || month > 12 || hour > 23 || minute > 59) return null;
	const wall = Date.UTC(year, month - 1, day, hour, minute);
	// Rejects the 31st of a 30-day month, which Date.UTC rolls over.
	if (new Date(wall).getUTCDate() !== day) return null;
	// The offset at the wall time read as UTC is right but for a few hours
	// around a clock change; asking again at the first guess settles it.
	const first = wall - offsetAt(wall, zone);
	return wall - offsetAt(first, zone);
}
