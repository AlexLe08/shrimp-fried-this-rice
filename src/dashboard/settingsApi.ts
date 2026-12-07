import type { RoleSettings } from '../settings/storage.ts';

// Bounded only: the route checks each against the server's roles.
const isRoleId = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= 20;

const isRoleList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every(isRoleId) && new Set(value).size === value.length;

/**
 * The server settings page's roles as it sends them, `{ manageServerIsAdmin:
 * boolean, adminRoleIds: [ids], moderatorRoleIds: [ids] }`, or null if it
 * isn't that: whether each role is one the server offers, how many, a role in
 * both lists, and whether the sender may change the admins are the route's
 * and storage's to check (decision 0025).
 */
export function readRoleSettings(body: unknown): RoleSettings | null {
	if (typeof body !== 'object' || body === null) return null;
	const { manageServerIsAdmin, adminRoleIds, moderatorRoleIds } = body as Record<string, unknown>;
	if (typeof manageServerIsAdmin !== 'boolean' || !isRoleList(adminRoleIds) || !isRoleList(moderatorRoleIds)) {
		return null;
	}
	return { manageServerIsAdmin, adminRoleIds, moderatorRoleIds };
}
