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

// A Discord snowflake: 17 to 20 digits.
const isChannelId = (value: unknown): value is string => typeof value === 'string' && /^\d{17,20}$/.test(value);

/**
 * The notices channel as the settings page sends it, `{ channelId: id | null }`
 * (null for none), or null if it isn't that. Whether the admin may choose the
 * channel is the route's to check, with the channel's permissions.
 */
export function readNoticesChannel(body: unknown): { channelId: string | null } | null {
	if (typeof body !== 'object' || body === null) return null;
	const { channelId } = body as Record<string, unknown>;
	if (channelId !== null && !isChannelId(channelId)) return null;
	return { channelId };
}
