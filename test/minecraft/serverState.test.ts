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

	it('reads whether chat reaches the game while the server is up, and leaves it out otherwise (decision 0018)', () => {
		expect(readStateReport({ up: true, players: [], chat: false })).toEqual({ up: true, players: [], chat: false });
		expect(readStateReport({ up: true, players: [], chat: true })).toEqual({ up: true, players: [], chat: true });
		expect(readStateReport({ up: true, players: [], chat: null })).toEqual({ up: true, players: [] });
		expect(readStateReport({ up: false, players: [], chat: false })).toEqual({ up: false, players: [] });
		expect(readStateReport({ up: null, players: [], chat: false })).toEqual({ up: null, players: [] });
		expect(readStateReport({ up: true, players: [], chat: 'no' })).toBeNull();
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
