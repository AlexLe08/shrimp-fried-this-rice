import { avatarFor, isMojangUuid } from './bridge/avatars.ts';
import { isPlayerName } from './bridge/settings.ts';
import { fetchLinkedMember, type LinkedMemberGuild } from './linkedMember.ts';
import { LEASE_MS, POLL_HOLD_MS, type HelperHub } from './helperHub.ts';
import { getLink, type MinecraftBridge } from './storage.ts';

// A linked player's own picture (decision 0007; the plan's A8, "Which picture
// a player gets"), for the helper to use with their chat in Discord. The
// helper asks when it sees the player log in, as the plan has it, so a
// `discord` picture is never stale for long; it keeps the answer in memory
// only, as links stay on the VM, and asks again when the bot says the link
// changed (LinkChanged).

/** What the helper reports when a player logs in (bridge/linkedPictures.ts). */
export interface JoinReport {
	player: string;
	/** From the login line, lowercase with dashes, as a link holds it. */
	uuid: string;
}

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The report as sent, or null if it isn't one. */
export function readJoinReport(message: unknown): JoinReport | null {
	if (typeof message !== 'object' || message === null) return null;
	const { player, uuid } = message as Record<string, unknown>;
	if (!isPlayerName(player) || typeof uuid !== 'string') return null;
	// The log's own form, as readLinkReport keeps it: one account written two
	// ways would never match its link.
	const canonical = uuid.toLowerCase();
	return CANONICAL_UUID.test(canonical) ? { player, uuid: canonical } : null;
}

// Discord's CDN picks the size from the URL. 128 px, as the helper asks
// mc-heads.net for skins, covers Discord's high-DPI display of a webhook's
// picture. PNG, as Discord's docs set no format for avatar_url and PNG is
// the one every client shows.
const DISCORD_PICTURE = { extension: 'png', size: 128 } as const;

/**
 * The picture's URL for the player's chat, or null for the bridge's own
 * pictures: no link for the name, one made with another account (the name
 * changed hands, or the server went offline-mode), `default`, or a member no
 * longer in the server (fetchLinkedMember deletes their links then) or one
 * Discord couldn't tell about just now.
 */
export async function linkedPictureFor(
	bridge: Pick<MinecraftBridge, 'id' | 'guild_id'>,
	report: JoinReport,
	guildOf: (guildId: string) => LinkedMemberGuild | undefined,
): Promise<string | null> {
	const { player, uuid } = report;
	if (!isMojangUuid(uuid)) return null;
	const link = getLink(bridge.id, player);
	if (!link || link.uuid !== uuid) return null;
	switch (link.picture) {
		case 'default':
			return null;
		case 'skin':
		case 'generated':
			// The helper's own rules, so a linked `skin` or `generated` looks as the
			// config's would for that player.
			return avatarFor(player, { default: { kind: link.picture }, players: new Map() }, { uuid }) ?? null;
		case 'discord': {
			const guild = guildOf(bridge.guild_id);
			if (!guild) return null;
			const member = await fetchLinkedMember(guild, link.user_id);
			return member?.displayAvatarURL(DISCORD_PICTURE) ?? null;
		}
	}
}

/** Queued for the helper when a name's link or its picture changes, so it asks again (the plan's A8, "Bot to helper"). */
export interface LinkChanged {
	kind: 'link-changed';
	name: string;
}

/**
 * Tells a connected helper that a name's linked picture may have changed:
 * linked, unlinked, removed by a manager, or a new choice. Only the name: the
 * helper asks again if that player is on, through the same check as a login,
 * so the answer is never older than the ask. Held as long as a session can
 * live without polling, as settings are; one missed is caught by the helper
 * asking again an hour on, at the player's next chat (bridge/linkedPictures.ts's
 * LINKED_PICTURE_TTL_MS), or at their next login.
 */
export function queueLinkChanged(hub: Pick<HelperHub, 'deliver'>, bridgeId: string, name: string): void {
	const message: LinkChanged = { kind: 'link-changed', name };
	if (!hub.deliver(bridgeId, message, LEASE_MS + POLL_HOLD_MS)) {
		console.error(`Minecraft: couldn't tell bridge ${bridgeId}'s helper a link changed: too many messages waiting.`);
	}
}
