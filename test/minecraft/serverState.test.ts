import { describe, expect, it } from 'vitest';
import { readStateReport } from '../../src/minecraft/serverState.ts';

describe('readStateReport', () => {
	it('reads up, down and unknown, with the players on', () => {
		expect(readStateReport({ up: true, players: ['Steve', 'Alex'] })).toEqual({ up: true, players: ['Steve', 'Alex'] });
		expect(readStateReport({ up: null, players: [] })).toEqual({ up: null, players: [] });
		expect(readStateReport({ up: false, players: [] })).toEqual({ up: false, players: [] });
	});

	it('keeps each player once, whatever the case, and nobody on a server that is down', () => {
		expect(readStateReport({ up: true, players: ['Steve', 'steve', 'Alex'] })?.players).toEqual(['Steve', 'Alex']);
		expect(readStateReport({ up: false, players: ['Steve'] })?.players).toEqual([]);
	});

	it('refuses anything else', () => {
		for (const message of [
			null,
			'up',
			{ players: [] },
			{ up: 'yes', players: [] },
			{ up: true },
			{ up: true, players: 'Steve' },
			{ up: true, players: ['Steve Two'] },
			{ up: true, players: [7] },
		]) {
			expect(readStateReport(message)).toBeNull();
		}
	});
});
