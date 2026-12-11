import { describe, it, expect, beforeEach } from 'vitest';
import {
	BOT_CHANGE_TTL_MS,
	__resetBotChangesForTests,
	dropBotChange,
	noteBotChange,
	takeBotChange,
} from '../../src/automations/botChanges.ts';

beforeEach(() => {
	__resetBotChangesForTests();
});

describe("the bot's noted role changes", () => {
	it('are taken once, by server, member, role and which way', () => {
		noteBotChange('g1', 'u1', 'r1', true, 2, 0);

		expect(takeBotChange('g2', 'u1', 'r1', true, 0)).toBeNull();
		expect(takeBotChange('g1', 'u2', 'r1', true, 0)).toBeNull();
		expect(takeBotChange('g1', 'u1', 'r2', true, 0)).toBeNull();
		expect(takeBotChange('g1', 'u1', 'r1', false, 0)).toBeNull();
		expect(takeBotChange('g1', 'u1', 'r1', true, 0)).toBe(2);
		expect(takeBotChange('g1', 'u1', 'r1', true, 0)).toBeNull();
	});

	it('expire, so a change Discord never reported marks no later one', () => {
		noteBotChange('g1', 'u1', 'r1', true, 0, 0);
		noteBotChange('g1', 'u2', 'r1', true, 0, 0);

		expect(takeBotChange('g1', 'u1', 'r1', true, BOT_CHANGE_TTL_MS - 1)).toBe(0);
		expect(takeBotChange('g1', 'u2', 'r1', true, BOT_CHANGE_TTL_MS)).toBeNull();
	});

	it('are dropped when Discord refused the change', () => {
		noteBotChange('g1', 'u1', 'r1', false, 0, 0);
		dropBotChange('g1', 'u1', 'r1', false);

		expect(takeBotChange('g1', 'u1', 'r1', false, 0)).toBeNull();
	});
});
