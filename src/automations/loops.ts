import type { AutomationSpec } from './spec.ts';

// Loops among a server's automations, refused when one is saved (decision
// 0028): with "this bot's changes" ticked, a role one gives or takes can start
// another, and two that give and take the same role would flip it forever.
// Every automation counts, switched on or not, so switching one on can never
// close a loop (the owner's call, 2026-12-10). Conditions and checks are left
// out, so this may refuse a pair that never loops in practice; the depth
// guard (memberEvents.ts) stops anything it lets through.

export interface LoopCandidate {
	name: string;
	spec: AutomationSpec;
}

/** Whether a role change `from` makes can start `to`. */
function canStart(from: AutomationSpec, to: AutomationSpec): boolean {
	const { trigger } = to;
	if (!to.botChangesTrigger || trigger.kind === 'member_joined') return false;
	const kind = trigger.kind === 'role_gained' ? 'add_roles' : 'remove_roles';
	return from.steps.some((step) => step.kind === kind && step.roleIds.includes(trigger.roleId));
}

/**
 * The names of automations that could start one another in a circle, in the
 * order they'd run, or null if none could. A server has at most 25.
 */
export function findLoop(automations: readonly LoopCandidate[]): string[] | null {
	// Not itself: it starts on gaining (or losing) the role, so giving (or
	// taking) that same role changes nothing the holders' record would see.
	// One that takes the role and gives it back in its own steps can start
	// itself again; the depth guard ends that after a few runs.
	const next = automations.map((from, self) =>
		automations.flatMap((to, index) => (index !== self && canStart(from.spec, to.spec) ? [index] : [])),
	);
	// Depth-first, marking each automation in progress until its successors
	// are done: reaching one in progress again is a circle.
	const state: ('new' | 'open' | 'done')[] = automations.map(() => 'new');
	const path: number[] = [];
	const visit = (index: number): number[] | null => {
		state[index] = 'open';
		path.push(index);
		for (const to of next[index]!) {
			if (state[to] === 'open') return path.slice(path.indexOf(to));
			if (state[to] === 'new') {
				const found = visit(to);
				if (found) return found;
			}
		}
		path.pop();
		state[index] = 'done';
		return null;
	};
	for (const index of automations.keys()) {
		if (state[index] !== 'new') continue;
		const found = visit(index);
		if (found) return found.map((i) => automations[i]!.name);
	}
	return null;
}
