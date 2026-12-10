import { PermissionFlagsBits } from 'discord.js';
import {
	MAX_CONDITIONS,
	MAX_MESSAGE_LENGTH,
	MAX_POSTS,
	MAX_ROLES_PER_LIST,
	MAX_STEPS,
	MAX_WAIT_MINUTES,
	rolesChangedBy,
	rolesNamedBy,
	type AutomationSpec,
} from '../automations/spec.ts';
import { MAX_AUTOMATIONS_PER_GUILD, MAX_AUTOMATION_NAME_LENGTH, type Automation } from '../automations/storage.ts';
import { adminMayChoose, noticesChannelChoices, type NoticesGuild } from '../settings/noticesChannel.ts';
import type { DashboardGuild, DashboardMember, DashboardRole } from './access.ts';

// What the Automations page's routes check and send (decision 0028): the
// body's shape here, the spec's in parseSpec, and against the server here.

/**
 * An automation as the page sends it, `{ name, spec }`, or null if it isn't
 * that. The name's length and the spec's shape are storage's and parseSpec's
 * to check, each saying what's wrong.
 */
export function readAutomationInput(body: unknown): { name: string; spec: unknown } | null {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
	const { name, spec } = body as Record<string, unknown>;
	if (typeof name !== 'string' || spec === undefined) return null;
	return { name, spec };
}

/** The switch as the page sends it, `{ enabled }`, or null. */
export function readEnabled(body: unknown): boolean | null {
	if (typeof body !== 'object' || body === null) return null;
	const { enabled } = body as Record<string, unknown>;
	return typeof enabled === 'boolean' ? enabled : null;
}

/** The server as the checks read it; discord.js's Guild fits it. */
export interface AutomationsGuild extends NoticesGuild {
	id: string;
	ownerId: string;
	roles: { cache: { get(id: string): DashboardRole | undefined; values(): Iterable<DashboardRole> } };
	members: { me?: Exclude<DashboardGuild['members']['me'], undefined> };
}

/**
 * Whether role `a` sits above role `b` in Discord's hierarchy: by position,
 * and between equal positions the older (lower ID) above, as discord.js's
 * comparePositions has it.
 */
export function isAbove(a: { id: string; position: number }, b: { id: string; position: number }): boolean {
	if (a.position !== b.position) return a.position > b.position;
	return /^\d+$/.test(a.id) && /^\d+$/.test(b.id) && BigInt(a.id) < BigInt(b.id);
}

/**
 * Whether the admin could give or take the role in Discord themselves: the
 * owner any, others with Manage Roles (Administrator counts) a role below
 * their highest. Never @everyone, nor a role an integration holds, which no
 * one can give. An automation can't hand out a role its admin couldn't
 * (decision 0028).
 */
export function canManageRole(guild: AutomationsGuild, admin: DashboardMember, role: DashboardRole): boolean {
	if (role.id === guild.id || role.managed) return false;
	if (admin.id === guild.ownerId) return true;
	const highest = admin.roles.highest;
	return !!highest && admin.permissions.has(PermissionFlagsBits.ManageRoles) && isAbove(highest, role);
}

/** Whether the bot has Manage Roles in the server (Administrator counts), which every role step needs. */
export function botManagesRoles(guild: AutomationsGuild): boolean {
	return !!guild.members.me?.permissions?.has(PermissionFlagsBits.ManageRoles);
}

/**
 * Whether the bot can give or take the role now: Manage Roles, and the role
 * below its own highest (Discord's hierarchy, which binds the owner's bot
 * too). Never @everyone or an integration's. A save goes ahead without it, as
 * the admin may fix it in Discord: the page warns (the plan's "Who sets them
 * up"), and a run refused pauses the automation.
 */
export function botCanGive(guild: AutomationsGuild, role: DashboardRole): boolean {
	if (role.id === guild.id || role.managed) return false;
	const highest = guild.members.me?.roles?.highest;
	return botManagesRoles(guild) && !!highest && isAbove(highest, role);
}

export type ServerProblem =
	| { error: 'unknown-role'; roleId: string }
	| { error: 'role-not-yours'; roleId: string }
	| { error: 'unusable-channel'; channelId: string };

/**
 * What in a spec, checked for its shape, the server or the admin refuses:
 * every role must be one of the server's (not @everyone: every member holds
 * it), every role a step gives or takes one the admin could manage, and every
 * channel one they could post in (as for the notices channel, decision 0025).
 * Channels and roles of another server aren't found here.
 */
export function problemWithServer(
	spec: AutomationSpec,
	guild: AutomationsGuild,
	admin: DashboardMember,
): ServerProblem | null {
	for (const roleId of rolesNamedBy(spec)) {
		if (roleId === guild.id || !guild.roles.cache.get(roleId)) return { error: 'unknown-role', roleId };
	}
	for (const roleId of rolesChangedBy(spec)) {
		if (!canManageRole(guild, admin, guild.roles.cache.get(roleId)!)) return { error: 'role-not-yours', roleId };
	}
	for (const step of spec.steps) {
		if (step.kind === 'post' && !adminMayChoose(guild, admin, step.channelId)) {
			return { error: 'unusable-channel', channelId: step.channelId };
		}
	}
	return null;
}

/**
 * Whether the admin can't see the channel: it exists, and Discord doesn't let
 * them view it. A channel gone isn't hidden (nothing's left to keep from them).
 */
function hiddenFrom(guild: AutomationsGuild, admin: DashboardMember, channelId: string): boolean {
	const channel = guild.channels.cache.get(channelId);
	return !!channel && !channel.permissionsFor?.(admin)?.has(PermissionFlagsBits.ViewChannel);
}

/** A post step the page shows without its channel or message. */
export type HiddenPost = { kind: 'post'; hidden: true };

/**
 * The automation as this admin may see it: a post in a channel they can't
 * view shows as a hidden post, neither its channel nor its message (the
 * owner's call, 2026-12-10, as the notices setting hides such a channel).
 * Then it isn't editable by them: a save sends the whole spec, which they
 * don't have, and they couldn't choose that channel anyway. The switch and
 * delete are still theirs.
 */
function asSeenBy(guild: AutomationsGuild, admin: DashboardMember, automation: Automation) {
	let editable = true;
	const steps = automation.spec.steps.map((step): AutomationSpec['steps'][number] | HiddenPost => {
		if (step.kind !== 'post' || !hiddenFrom(guild, admin, step.channelId)) return step;
		editable = false;
		return { kind: 'post', hidden: true };
	});
	return { spec: { ...automation.spec, steps }, editable };
}

/** Everything the Automations page shows, for this admin. */
export function automationsPage(
	guild: AutomationsGuild,
	admin: DashboardMember,
	automations: readonly Automation[],
	runsOf: (automationId: number) => number,
) {
	return {
		automations: automations.map((a) => ({
			id: a.id,
			name: a.name,
			...asSeenBy(guild, admin, a),
			enabled: a.enabled,
			pausedReason: a.pausedReason,
			updatedAt: a.updatedAt,
			runsUnderWay: runsOf(a.id),
		})),
		// Every role but @everyone, highest first, as Discord lists them: one an
		// integration holds can still be watched (gaining Server Booster), not given.
		roles: [...guild.roles.cache.values()]
			.filter((role) => role.id !== guild.id)
			.sort((a, b) => (isAbove(a, b) ? -1 : isAbove(b, a) ? 1 : 0))
			.map((role) => ({
				id: role.id,
				name: role.name,
				canGive: canManageRole(guild, admin, role),
				botCanGive: botCanGive(guild, role),
			})),
		botManagesRoles: botManagesRoles(guild),
		channels: noticesChannelChoices(guild, admin),
		limits: {
			automations: MAX_AUTOMATIONS_PER_GUILD,
			nameLength: MAX_AUTOMATION_NAME_LENGTH,
			conditions: MAX_CONDITIONS,
			steps: MAX_STEPS,
			posts: MAX_POSTS,
			rolesPerList: MAX_ROLES_PER_LIST,
			messageLength: MAX_MESSAGE_LENGTH,
			waitMinutes: MAX_WAIT_MINUTES,
		},
	};
}
