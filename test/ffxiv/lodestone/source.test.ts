import { describe, expect, it } from 'vitest';
import { CATEGORIES, LOCALES, isLocale } from '../../../src/ffxiv/lodestone/source.ts';

describe('isLocale', () => {
	it('accepts each Lodestone locale', () => {
		for (const locale of LOCALES) expect(isLocale(locale)).toBe(true);
	});

	it('refuses anything else, which the news API would answer with NA items', () => {
		for (const value of ['us', 'NA', 'en', '', ' na', 'na ', undefined, null, 1, {}]) {
			expect(isLocale(value)).toBe(false);
		}
	});
});

it('names the six categories C0 confirmed', () => {
	expect(CATEGORIES).toEqual(['topics', 'notices', 'maintenance', 'updates', 'status', 'developers']);
});
