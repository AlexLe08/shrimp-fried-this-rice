// The owner's call (2026-12-06), for a server of up to 3000 members: a
// column per member stops being readable well before that, so past this many
// members the grid has the viewer's own column and those they pin, at most
// this many, and the summary has everyone.
export const MAX_PINS = 10;

/** Members' places, most complete first, then longest-standing. */
export function rankMembers(counts: readonly number[]): number[] {
	return counts.map((_, index) => index).sort((a, b) => counts[b]! - counts[a]! || a - b);
}

/** Whether the grid has a column for every member, so there's nothing to pin. */
export function everyoneShown(memberCount: number): boolean {
	return memberCount <= MAX_PINS;
}

/**
 * The members with a column of their own, in order, the viewer's own column
 * aside: everyone, longest-standing first, at MAX_PINS members or fewer; past
 * that, those the viewer pinned. Pins are kept by label (`memberLabel`), not
 * by place: a place shifts when a member leaves, and the page has no IDs
 * (decision 0021). Two members of one name share a pin, the longer-standing
 * shown, unless pinned twice.
 */
export function gridColumns(labels: readonly string[], you: number | null, pins: readonly string[]): number[] {
	if (everyoneShown(labels.length)) return labels.map((_, index) => index).filter((index) => index !== you);
	const columns: number[] = [];
	for (const pin of pins) {
		const index = labels.findIndex((label, i) => label === pin && i !== you && !columns.includes(i));
		if (index >= 0) columns.push(index);
		if (columns.length === MAX_PINS) break;
	}
	return columns;
}

/** Where a collection's pins are kept in this browser. */
export function pinsKey(guildId: string, collectionId: number): string {
	return `collection-pins:${guildId}:${collectionId}`;
}

/** The pins kept in this browser: none if there are none, or storage is off, as in some private windows. */
export function loadPins(key: string, storage: Storage | undefined = globalThis.localStorage): string[] {
	try {
		const value: unknown = JSON.parse(storage?.getItem(key) ?? '[]');
		return Array.isArray(value) && value.every((pin) => typeof pin === 'string') ? value : [];
	} catch {
		return [];
	}
}

export function savePins(
	key: string,
	pins: readonly string[],
	storage: Storage | undefined = globalThis.localStorage,
): void {
	try {
		storage?.setItem(key, JSON.stringify(pins));
	} catch {
		// Full or turned off: the pins last as long as the page.
	}
}
