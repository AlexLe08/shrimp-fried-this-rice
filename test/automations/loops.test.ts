import { describe, it, expect } from 'vitest';
import { findLoop } from '../../src/automations/loops.ts';
import type { AutomationSpec, Step, Trigger } from '../../src/automations/spec.ts';

const A = '111111111111111111';
const B = '222222222222222222';

function automation(name: string, trigger: Trigger, steps: Step[], botChangesTrigger = true) {
	const spec: AutomationSpec = { version: 1, trigger, conditions: [], steps, botChangesTrigger };
	return { name, spec };
}

const give = (roleId: string): Step => ({ kind: 'add_roles', roleIds: [roleId] });
const take = (roleId: string): Step => ({ kind: 'remove_roles', roleIds: [roleId] });

describe('findLoop', () => {
	it('finds two automations giving and taking the same role, in the order they run', () => {
		const loop = findLoop([
			automation('welcome', { kind: 'member_joined' }, [give(B)]),
			automation('take it', { kind: 'role_gained', roleId: A }, [take(A)]),
			automation('give it back', { kind: 'role_lost', roleId: A }, [give(A)]),
		]);

		expect(loop).toEqual(['take it', 'give it back']);
	});

	it('finds a longer circle through two roles', () => {
		expect(
			findLoop([
				automation('a to b', { kind: 'role_gained', roleId: A }, [give(B)]),
				automation('b to not a', { kind: 'role_gained', roleId: B }, [take(A)]),
				automation('not a to a', { kind: 'role_lost', roleId: A }, [give(A)]),
			]),
		).toEqual(['a to b', 'b to not a', 'not a to a']);
	});

	it('finds none when one in the circle has its box unticked', () => {
		expect(
			findLoop([
				automation('take it', { kind: 'role_gained', roleId: A }, [take(A)]),
				automation('give it back', { kind: 'role_lost', roleId: A }, [give(A)], false),
			]),
		).toBeNull();
	});

	it('finds none in a chain, nor in one giving the role it starts on', () => {
		expect(
			findLoop([
				automation('join role', { kind: 'member_joined' }, [give(A)]),
				automation('check-in', { kind: 'role_gained', roleId: A }, [give(B)]),
				automation('again', { kind: 'role_gained', roleId: B }, [give(B)]),
			]),
		).toBeNull();
	});

	it('tells a gain from a loss: taking a role starts nothing waiting for it to be gained', () => {
		expect(
			findLoop([
				automation('one', { kind: 'role_gained', roleId: A }, [take(B)]),
				automation('two', { kind: 'role_gained', roleId: B }, [give(A)]),
			]),
		).toBeNull();
	});
});
