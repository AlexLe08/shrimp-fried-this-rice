import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isDatedAnnouncement } from '../../../src/ffxiv/lodestone/announcements.ts';

const na = JSON.parse(
	readFileSync(new URL('./fixtures/lodestonenews-all-na-2026-12-12.json', import.meta.url), 'utf8'),
) as Record<string, { title: string }[]>;

describe('isDatedAnnouncement', () => {
	it('marks the NA topics C0 saved that give a date, a few that may not (a button no one presses costs little), and no others', () => {
		const marked = na['topics']!.map((item) => item.title).filter((title) =>
			isDatedAnnouncement('na', 'topics', title),
		);
		expect(marked).toEqual([
			'Additional Eorzean Symphony World Tour Performances Announced!',
			'Starlight Celebration Begins December 17!',
			'Crucible Rankings Season 2 Commences!',
			'FANTASIAN Neo Dimension Collaboration Items Return!',
			'Letter from the Producer LIVE Part XCIV Airs Friday, December 4!',
			'Announcing the Eorzean Symphony World Tour!',
			'Moogle Treasure Trove - The Second Hunt for Astronomy Commences December 1!',
			'Letter from the Producer LIVE Part XCIV Set for December 4',
			'Fan Festival 2026 Official Merchandise Round 3 – Pre-orders Available in Asia & Oceania!',
			'Crucible Rankings Season 1 Concludes Soon & Season 2 Start Date Announced',
			'The Road to Evercold Promotion Begins Today!',
		]);
	});

	it('marks a housing demolition notice, not the weekly RMT one', () => {
		expect(isDatedAnnouncement('na', 'notices', 'Resumption of Automatic Housing Demolition Timer (Oct. 22)')).toBe(
			true,
		);
		expect(
			isDatedAnnouncement('na', 'notices', 'Actions Taken Against In-Game RMT & Other Illicit Activities (Dec. 10)'),
		).toBe(false);
	});

	it('marks nothing in maintenance, updates, status or the blog, or outside the English regions', () => {
		const title = 'Starlight Celebration Begins December 17!';
		for (const category of ['maintenance', 'updates', 'status', 'developers'] as const) {
			expect(isDatedAnnouncement('na', category, title)).toBe(false);
		}
		expect(isDatedAnnouncement('eu', 'topics', title)).toBe(true);
		for (const locale of ['fr', 'de', 'jp'] as const) expect(isDatedAnnouncement(locale, 'topics', title)).toBe(false);
	});
});
