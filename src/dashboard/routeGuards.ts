import type { Context, MiddlewareHandler } from 'hono';
import type { DashboardGuild, DashboardMember, ServerRights } from './access.ts';
import type { Env } from './app.ts';
import type { LiveStreams } from './liveStreams.ts';

// What createApp gives the route files of each area (automationsRoutes.ts,
// ffxivRoutes.ts): one shape and one set of names, so a route moved between
// files keeps its guards.

/** createApp's clock, streams, guards, member lookups, 404 and the settings' body limit. */
export interface RouteDeps {
	now: () => number;
	streams: LiveStreams;
	guildIn(guildId: string): DashboardGuild | undefined;
	/** `requires('admin')`: the server's admins (decision 0025). */
	requireAdmin: MiddlewareHandler<Env>;
	/** The rights asked of Discord afresh, not the 30 s answer (decision 0012). */
	freshRights(c: Context<Env>): Promise<ServerRights | null>;
	/** The member fetched afresh, for their roles and permissions; null if gone or Discord failed. */
	freshMember(guild: DashboardGuild, userId: string): Promise<DashboardMember | null>;
	/** Counts a read that fetches the member afresh against the account's Discord checks (decision 0039). */
	asksDiscord: MiddlewareHandler<Env>;
	notFound(c: Context): Response | Promise<Response>;
	/** The settings' own body limit, 1 kB. */
	settingsLimit: MiddlewareHandler;
}

type FreshDeps = Pick<RouteDeps, 'guildIn' | 'freshRights' | 'freshMember'>;

/**
 * A change's check with Discord (decision 0012): the right asked afresh,
 * then, with `member`, the member fetched for the roles and permissions
 * that the rights don't keep (the channels they may choose, the roles they
 * may give). Null, for a 404, if they've lost the right, left, or Discord
 * didn't answer.
 */
export async function afresh(
	deps: FreshDeps,
	c: Context<Env>,
	right: 'admin' | 'moderator',
): Promise<{ guild: DashboardGuild } | null>;
export async function afresh(
	deps: FreshDeps,
	c: Context<Env>,
	right: 'admin' | 'moderator',
	options: { member: true },
): Promise<{ guild: DashboardGuild; member: DashboardMember } | null>;
export async function afresh(
	deps: FreshDeps,
	c: Context<Env>,
	right: 'admin' | 'moderator',
	options?: { member: true },
) {
	const fresh = await deps.freshRights(c);
	const guild = deps.guildIn(c.get('server').id);
	if (!fresh?.[right] || !guild) return null;
	if (!options?.member) return { guild };
	const member = await deps.freshMember(guild, c.get('session').user_id);
	return member ? { guild, member } : null;
}
