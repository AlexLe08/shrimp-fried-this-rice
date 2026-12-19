import { serverNameProblem } from './bridge/config.ts';
import { POST_KINDS, isPostKind, isSettingsPicture, type PostKind } from './bridge/settings.ts';
import { isPlayerName } from './bridge/shapes.ts';
import { isColour, isPrefix } from './bridge/toMinecraft.ts';
import { DOWN_MARK } from './downMark.ts';
import {
	MAX_DOWN_NOTICE_GAP_MINUTES,
	MIN_DOWN_NOTICE_GAP_MINUTES,
	getPlayerPictures,
	type DefaultPicture,
	type DownMarkSettings,
	type MinecraftBridge,
	type PlayerPicture,
} from './storage.ts';

// What the helper is told of its bridge's settings (the plan's A8, "Bot to
// helper"): with each connect, so a restart of either end refreshes them,
// and, from the dashboard (A8f), queued as a message when they change. The
// helper keeps the last ones in a cache file, so its posts keep their name
// and pictures while the bot is away. Linked players' pictures aren't here:
// links stay on the VM (decision 0007).

export interface BridgeSettings {
	kind: 'settings';
	serverName: string;
	prefix: string;
	colour: string;
	/** null: the helper's config decides. */
	defaultPicture: DefaultPicture | null;
	/** Set in the dashboard; they win over the config's for the same name. */
	pictures: { name: string; picture: PlayerPicture }[];
	/** The kinds of post turned off; a helper too old to know this field posts everything. */
	hiddenPosts: PostKind[];
}

export function bridgeSettings(bridge: MinecraftBridge): BridgeSettings {
	return {
		kind: 'settings',
		serverName: bridge.server_name,
		prefix: bridge.prefix,
		colour: bridge.colour,
		defaultPicture: bridge.default_picture,
		pictures: getPlayerPictures(bridge.id).map(({ name, picture }) => ({ name, picture })),
		hiddenPosts: hiddenPostsOf(bridge),
	};
}

/** The kinds of post a bridge has turned off, as stored. */
export function hiddenPostsOf(bridge: MinecraftBridge): PostKind[] {
	return bridge.hidden_posts.split(',').filter(isPostKind);
}

/** The settings a manager changes in the dashboard, as storage takes them. */
export interface SettingsChange {
	serverName: string;
	prefix: string;
	colour: string;
	/** null hands the default back to the helper's config. */
	defaultPicture: DefaultPicture | null;
	/** Undefined keeps what's saved: a form from before the switches existed. */
	hiddenPosts?: PostKind[];
	/** What the bot does with chat posted while the server is down; undefined keeps what's saved, as above. */
	down?: DownMarkSettings;
}

export type SettingsField =
	Exclude<keyof SettingsChange, 'hiddenPosts' | 'down'> | 'downNoticeGapMinutes' | 'downEmoji';

/** The down mark's settings as the form sends them. */
export interface DownMarkForm {
	reactions: boolean;
	notice: boolean;
	noticeGapMinutes: string;
	emoji: string;
}

// One emoji as Unicode recommends it for general use (RGI): what Discord
// takes as a standard emoji reaction. A server's own emoji isn't offered,
// as the bot may not be able to use it, and losing it would stop the mark.
const ONE_EMOJI = /^\p{RGI_Emoji}$/v;

const DEFAULT_PICTURES: ReadonlySet<string> = new Set(['generated', 'skin', 'none'] satisfies DefaultPicture[]);

/** The settings form as sent, each field typed, for checkSettingsChange to judge. */
export interface SettingsForm {
	serverName: string;
	prefix: string;
	colour: string;
	defaultPicture: string;
	/** The switches can't be refused: each is on or off. Undefined keeps what's saved. */
	hiddenPosts?: PostKind[];
	/** Undefined keeps what's saved. */
	down?: DownMarkForm;
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * The settings form from the page's JSON body (`/app`, decision 0038, P7),
 * typed here so nothing past it handles an unknown: a field missing or not
 * text is '', which the checks refuse; a kind of post the helper doesn't know
 * is dropped. `hiddenPosts` or `down` sent as something else, or not at all,
 * keeps what's saved, as a page loaded before either existed sends neither.
 */
export function readSettingsForm(body: Record<string, unknown>): SettingsForm {
	const { hiddenPosts, down } = body;
	const downFields =
		typeof down === 'object' && down !== null && !Array.isArray(down) ? (down as Record<string, unknown>) : null;
	return {
		serverName: textOf(body['serverName']),
		prefix: textOf(body['prefix']),
		colour: textOf(body['colour']),
		defaultPicture: textOf(body['defaultPicture']),
		...(Array.isArray(hiddenPosts) ? { hiddenPosts: POST_KINDS.filter((kind) => hiddenPosts.includes(kind)) } : {}),
		...(downFields
			? {
					down: {
						reactions: downFields['reactions'] === true,
						notice: downFields['notice'] === true,
						noticeGapMinutes: textOf(downFields['noticeGapMinutes']),
						emoji: textOf(downFields['emoji']),
					},
				}
			: {}),
	};
}

/**
 * Checks the settings form by the helper's own rules (bridge/settings.ts),
 * as the helper ignores a field it would refuse and keeps its config's:
 * saving one would show the manager a setting that never applies. Every
 * refused field is named, so the form can say all that's wrong at once.
 */
export function checkSettingsChange(
	form: SettingsForm,
): { ok: true; change: SettingsChange } | { ok: false; refused: SettingsField[] } {
	const serverName = form.serverName.trim();
	const prefix = form.prefix.trim();
	// Hex colours mean the same in either case; named ones are lowercase only.
	const colour = form.colour.trim().toLowerCase();
	const picture = form.defaultPicture;

	const refused: SettingsField[] = [];
	if (serverNameProblem(serverName) !== undefined) refused.push('serverName');
	if (!isPrefix(prefix)) refused.push('prefix');
	if (!isColour(colour)) refused.push('colour');
	if (picture !== '' && !DEFAULT_PICTURES.has(picture)) refused.push('defaultPicture');
	let down: DownMarkSettings | undefined;
	if (form.down) {
		const gapText = form.down.noticeGapMinutes.trim();
		const gap = Number(gapText);
		// Not needed while the bridge doesn't react; an empty one is the default then.
		const emoji = form.down.emoji.trim() || (form.down.reactions ? '' : DOWN_MARK);
		if (!/^\d+$/.test(gapText) || gap < MIN_DOWN_NOTICE_GAP_MINUTES || gap > MAX_DOWN_NOTICE_GAP_MINUTES) {
			refused.push('downNoticeGapMinutes');
		}
		if (!ONE_EMOJI.test(emoji)) refused.push('downEmoji');
		down = { reactions: form.down.reactions, notice: form.down.notice, noticeGapMinutes: gap, emoji };
	}
	if (refused.length > 0) return { ok: false, refused };
	return {
		ok: true,
		change: {
			serverName,
			prefix,
			colour,
			defaultPicture: picture === '' ? null : (picture as DefaultPicture),
			...(form.hiddenPosts ? { hiddenPosts: form.hiddenPosts } : {}),
			...(down ? { down } : {}),
		},
	};
}

/** A picture a manager sets for one player, or removes (null: the helper's config decides). */
export interface PictureChange {
	name: string;
	picture: PlayerPicture | null;
}

export type PictureField = keyof PictureChange;

/**
 * Checks a player's picture by the helper's own rules, as checkSettingsChange
 * does: a name the helper wouldn't take, or a picture it would refuse, would
 * show the manager a picture that never applies. An empty picture removes it.
 */
export function checkPictureChange(form: {
	name: string;
	picture: string;
}): { ok: true; change: PictureChange } | { ok: false; refused: PictureField[] } {
	const name = form.name.trim();
	const picture = form.picture;
	const refused: PictureField[] = [];
	if (!isPlayerName(name)) refused.push('name');
	if (picture !== '' && !isSettingsPicture(picture)) refused.push('picture');
	if (refused.length > 0) return { ok: false, refused };
	return { ok: true, change: { name, picture: picture === '' ? null : (picture as PlayerPicture) } };
}
