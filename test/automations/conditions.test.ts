import { describe, it, expect } from 'vitest';
import { conditionHolds, conditionsHold, type MemberState } from '../../src/automations/conditions.ts';
import type { Condition } from '../../src/automations/spec.ts';

const GUEST = '111111111111111111';
const FC = '222222222222222222';

const guest: MemberState = { guildId: 'g1', userId: 'u1', roleIds: new Set([GUEST]), pending: false, isBot: false };

describe('conditionHolds', () => {
	it.each([
		[{ kind: 'has_roles', roleIds: [GUEST, FC], match: 'any' }, true],
		[{ kind: 'has_roles', roleIds: [GUEST, FC], match: 'all' }, false],
		[{ kind: 'has_roles', roleIds: [GUEST], match: 'all' }, true],
		[{ kind: 'lacks_roles', roleIds: [FC] }, true],
		[{ kind: 'lacks_roles', roleIds: [FC, GUEST] }, false],
		[{ kind: 'is_bot', value: false }, true],
		[{ kind: 'is_bot', value: true }, false],
	] satisfies [Condition, boolean][])('%o is %s for a human guest', (condition, holds) => {
		expect(conditionHolds(condition, guest)).toBe(holds);
	});
});

describe('conditionsHold', () => {
	it('holds when every condition does, and with none', () => {
		expect(conditionsHold([], guest)).toBe(true);
		expect(
			conditionsHold(
				[
					{ kind: 'is_bot', value: false },
					{ kind: 'lacks_roles', roleIds: [FC] },
				],
				guest,
			),
		).toBe(true);
		expect(
			conditionsHold(
				[
					{ kind: 'is_bot', value: false },
					{ kind: 'lacks_roles', roleIds: [GUEST] },
				],
				guest,
			),
		).toBe(false);
	});
});
