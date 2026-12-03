import { describe, expect, it } from 'vitest';
import { canonicalUuid, isObject, isPlayerName } from '../../../src/minecraft/bridge/shapes.ts';

describe('isObject', () => {
	it('is true only for a JSON object', () => {
		expect(isObject({})).toBe(true);
		expect(isObject({ a: 1 })).toBe(true);
		expect(isObject(null)).toBe(false);
		expect(isObject([])).toBe(false);
		expect(isObject('text')).toBe(false);
		expect(isObject(1)).toBe(false);
		expect(isObject(undefined)).toBe(false);
	});
});

describe('isPlayerName', () => {
	it.each(['Steve', 'a', 'Alex_08', 'ABCDEFGHIJKLMNOP'])('takes %s', (name) => {
		expect(isPlayerName(name)).toBe(true);
	});

	it.each(['', 'ABCDEFGHIJKLMNOPQ', 'two words', 'Stéve', '@a', 'Steve]', 1, null, undefined])('refuses %j', (name) => {
		expect(isPlayerName(name)).toBe(false);
	});
});

describe('canonicalUuid', () => {
	const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

	it('lowercases a UUID with dashes', () => {
		expect(canonicalUuid(UUID)).toBe(UUID);
		expect(canonicalUuid(UUID.toUpperCase())).toBe(UUID);
	});

	it('refuses one without dashes, or anything else', () => {
		expect(canonicalUuid(UUID.replaceAll('-', ''))).toBeNull();
		expect(canonicalUuid(`${UUID}0`)).toBeNull();
		expect(canonicalUuid('Steve')).toBeNull();
	});
});
