import type { Condition } from './spec.ts';

/** What the conditions read of a member: their roles now, and Discord's own bot flag. */
export interface MemberState {
	guildId: string;
	userId: string;
	roleIds: ReadonlySet<string>;
	/** Still in the server's rules screening. */
	pending: boolean;
	isBot: boolean;
}

export function conditionHolds(condition: Condition, member: MemberState): boolean {
	switch (condition.kind) {
		case 'has_roles':
			return condition.match === 'all'
				? condition.roleIds.every((id) => member.roleIds.has(id))
				: condition.roleIds.some((id) => member.roleIds.has(id));
		case 'lacks_roles':
			return !condition.roleIds.some((id) => member.roleIds.has(id));
		case 'is_bot':
			return member.isBot === condition.value;
	}
}

export function conditionsHold(conditions: readonly Condition[], member: MemberState): boolean {
	return conditions.every((condition) => conditionHolds(condition, member));
}
