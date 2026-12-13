import type { Locale } from './source.ts';

// Reading a maintenance post's title, for the Discord events C3 makes from
// them (decision 0031; docs/plans/ffxiv-page.md). Pure, and tested against
// the titles C0 saved.

/**
 * The kinds of maintenance an admin ticks for events (the owner, 2026-12-12):
 * - `all-worlds`: the game's All Worlds maintenance, and an emergency naming no data center;
 * - `data-center`: one naming the server's own data center, its emergencies too;
 * - `lodestone`, `companion`, `mog-station` (the Online Store with it):
 *   the services';
 * - `other`: anything else (a few Worlds, PlayStation Network, the forums).
 */
export const EVENT_KINDS = ['all-worlds', 'data-center', 'lodestone', 'companion', 'mog-station', 'other'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** Ticked to start, when an admin first turns events on (the owner's call). */
export const DEFAULT_EVENT_KINDS: readonly EventKind[] = ['all-worlds'];

export function isEventKind(value: unknown): value is EventKind {
	return typeof value === 'string' && (EVENT_KINDS as readonly string[]).includes(value);
}

/**
 * The game's physical data centers, by region, as the Lodestone names them
 * (checked 2026-12-13: Shadow closed in August 2024).
 */
export const DATA_CENTERS = [
	'Aether',
	'Crystal',
	'Dynamis',
	'Primal',
	'Chaos',
	'Light',
	'Materia',
	'Elemental',
	'Gaia',
	'Mana',
	'Meteor',
] as const;
export type DataCenter = (typeof DATA_CENTERS)[number];

export function isDataCenter(value: unknown): value is DataCenter {
	return typeof value === 'string' && (DATA_CENTERS as readonly string[]).includes(value);
}

/**
 * The locales whose maintenance times hold up (C0: 20 of 20 in `na` and `eu`).
 * `de`'s can end before they start and its follow-ups rename the post, and
 * `fr` and `jp` give none, so their servers get the posts without events
 * (the owner's calls on C0).
 */
export const EVENT_LOCALES: readonly Locale[] = ['na', 'eu'];

const word = (text: string) => new RegExp(`\\b${text}\\b`, 'i');

/** Which kind of maintenance a title is, and every data center it names. English titles only (`na`, `eu`). */
export function maintenanceKind(title: string): { kind: EventKind; dataCenters: DataCenter[] } {
	const dataCenters = DATA_CENTERS.filter((name) => word(name).test(title));
	// The services first: "Companion App Emergency Maintenance" is the app's.
	if (word('lodestone').test(title)) return { kind: 'lodestone', dataCenters };
	if (word('companion').test(title)) return { kind: 'companion', dataCenters };
	if (word('mog station').test(title) || word('online store').test(title)) return { kind: 'mog-station', dataCenters };
	// "All Worlds Maintenance for the Oceanian Data Center Relocation" is All Worlds.
	if (word('all worlds').test(title)) return { kind: 'all-worlds', dataCenters };
	// A data center's emergency is that data center's, so servers elsewhere
	// with All Worlds ticked don't get an event for it; one naming none is
	// the game's, as All Worlds.
	if (dataCenters.length > 0) return { kind: 'data-center', dataCenters };
	if (word('emergency').test(title)) return { kind: 'all-worlds', dataCenters };
	return { kind: 'other', dataCenters };
}

/**
 * What ties a follow-up to its maintenance: the title without the suffix
 * after its dates' bracket ("(Nov. 9-10): Follow-up", "…: Completed Early"),
 * spaces collapsed (one NA title drops the space before its bracket) and case
 * ignored. Only a suffix after the bracket goes, so a colon earlier in a
 * title is kept in both the post and its follow-ups.
 */
export function titleStem(title: string): string {
	return title
		.replace(/\)\s*:[^()]*$/, ')')
		.replace(/\s+/g, '')
		.toLowerCase();
}
