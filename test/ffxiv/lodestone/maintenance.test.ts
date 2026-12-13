import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { maintenanceKind, titleStem, windowsMeet } from '../../../src/ffxiv/lodestone/maintenance.ts';

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const naTitles = (
	JSON.parse(readFileSync(fixture('lodestonenews-all-na-2026-12-12.json'), 'utf8')) as {
		maintenance: { title: string }[];
	}
).maintenance.map((item) => item.title);
const euTitles = (
	JSON.parse(readFileSync(fixture('lodestonenews-maintenance-eu-2026-12-12.json'), 'utf8')) as { title: string }[]
).map((item) => item.title);

describe('maintenanceKind', () => {
	it('sorts every NA and EU maintenance title C0 saved', () => {
		const kinds = (titles: string[]) => titles.map((title) => [title, maintenanceKind(title).kind]);
		const expected = (title: string) =>
			/lodestone/i.test(title)
				? 'lodestone'
				: /companion/i.test(title)
					? 'companion'
					: /mog station/i.test(title)
						? 'mog-station'
						: 'all-worlds';
		for (const title of [...naTitles, ...euTitles]) {
			expect([title, maintenanceKind(title).kind]).toEqual([title, expected(title)]);
		}
		// Every kind but the data center's and other's is among them.
		expect(new Set(kinds(naTitles).map(([, kind]) => kind))).toEqual(
			new Set(['lodestone', 'companion', 'mog-station', 'all-worlds']),
		);
	});

	it.each([
		['All Worlds Maintenance for the Oceanian Data Center Relocation (Dec. 7-8)', 'all-worlds', null],
		['Companion App Emergency Maintenance (Oct. 21): Follow-up', 'companion', null],
		['Online Store / Mog Station Maintenance (Nov. 15)', 'mog-station', null],
		['Emergency Maintenance (Jan. 3)', 'all-worlds', null],
		['Aether Data Center Emergency Maintenance (Jan. 3)', 'all-worlds', 'Aether'],
		['Light Data Center Maintenance (Feb. 4)', 'data-center', 'Light'],
		['Dynamis Data Center Server Maintenance (Feb. 4): Follow-up', 'data-center', 'Dynamis'],
		['PlayStation™Network Maintenance (Mar. 1)', 'other', null],
		['Select Worlds Maintenance (Mar. 2)', 'other', null],
	])('reads %s as %s', (title, kind, dataCenter) => {
		expect(maintenanceKind(title)).toEqual({ kind, dataCenter });
	});

	it('names a data center only as a whole word', () => {
		expect(maintenanceKind('Manaplasm Maintenance (Mar. 2)')).toEqual({ kind: 'other', dataCenter: null });
	});
});

describe('titleStem', () => {
	it('ties each NA and EU follow-up C0 saved to its post', () => {
		for (const titles of [naTitles, euTitles]) {
			const stems = new Set(titles.filter((title) => !/\)\s*:/.test(title)).map(titleStem));
			for (const followUp of titles.filter((title) => /\)\s*:/.test(title))) {
				// The Oct. 21 emergency's first post had left the 20 by Dec. 12.
				if (followUp.includes('Oct. 21')) continue;
				expect([followUp, stems.has(titleStem(followUp))]).toEqual([followUp, true]);
			}
		}
	});

	it('keeps a colon before the dates in both the post and its follow-up', () => {
		const post = 'Notice: All Worlds Maintenance (Jan. 3)';
		expect(titleStem(`${post}: Follow-up 2`)).toBe(titleStem(post));
		expect(titleStem(post)).toBe('notice:allworldsmaintenance(jan.3)');
	});
});

describe('windowsMeet', () => {
	it('counts windows that overlap or only touch, not ones apart', () => {
		expect(windowsMeet({ start: 0, end: 10 }, { start: 5, end: 20 })).toBe(true);
		expect(windowsMeet({ start: 0, end: 10 }, { start: 10, end: 20 })).toBe(true);
		expect(windowsMeet({ start: 0, end: 10 }, { start: 11, end: 20 })).toBe(false);
	});
});
