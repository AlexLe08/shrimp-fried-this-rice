import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { ReminderState } from '../reminders/reminderState.ts';
import type { PictureField, SettingsField } from '../minecraft/bridgeSettings.ts';
import { GENERATED_AVATARS, hashName, skinUrl } from '../minecraft/bridge/avatars.ts';
import { POST_KINDS, type PostKind } from '../minecraft/bridge/settings.ts';
import type { ChannelChoice } from '../minecraft/dashboardPairing.ts';
import type { BotPermission, HelperConfig, PairingRefusal } from '../minecraft/pairing.ts';
import type { ServerState } from '../minecraft/serverState.ts';
import {
	MAX_DOWN_NOTICE_GAP_MINUTES,
	MIN_DOWN_NOTICE_GAP_MINUTES,
	type DefaultPicture,
	type LinkPicture,
	type PlayerPicture,
} from '../minecraft/storage.ts';
import type { ServerRights } from './access.ts';

type Page = HtmlEscapedString | Promise<HtmlEscapedString>;

// Every value interpolated below is escaped by `html`; nothing here uses raw().
function layout(title: string, body: Page): Page {
	return html`<!doctype html>
		<html lang="en">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>${title} · Shrimp Fried Rice</title>
			</head>
			<body>
				<main>${body}</main>
			</body>
		</html>`;
}

export function homePage(signedInAs: string | null, loginAvailable: boolean): Page {
	if (signedInAs !== null) {
		return layout(
			'Dashboard',
			html`<h1>Shrimp Fried Rice</h1>
				<p>Signed in as ${signedInAs}.</p>
				<p><a href="/servers">Your servers</a></p>
				<form method="post" action="/logout"><button type="submit">Log out</button></form>`,
		);
	}
	return layout(
		'Dashboard',
		html`<h1>Shrimp Fried Rice</h1>
			${
				loginAvailable
					? html`<p><a href="/login">Log in with Discord</a></p>`
					: html`<p>Login isn't set up on this bot.</p>`
			}`,
	);
}

/** A server in the list: the user's rights there, and whether it has a Minecraft server to link or a collection. */
export type ServerListItem = ServerRights & { hasBridges: boolean; hasCollections: boolean };

// The server's name links its first page the user may open, as the others
// would answer 404: reminders, then Minecraft servers, then their own
// accounts, then collections. Collections and their settings are `/app`'s
// pages, served by Cloudflare on this hostname (decision 0019).
function serverItem(server: ServerListItem): Page {
	const minecraft = `/servers/${server.id}/minecraft`;
	const accounts = server.hasBridges ? `${minecraft}/accounts` : null;
	const collections = `/app/servers/${server.id}/collections`;
	const accountsLink = accounts ? html` · <a href="${accounts}">My Minecraft accounts</a>` : '';
	const settingsLink = server.owner
		? html` · <a href="/app/servers/${server.id}/collection-settings">Who sees usernames</a>`
		: '';
	const collectionsLinks = html`${
		server.hasCollections ? html` · <a href="${collections}">Collections</a>` : ''
	}${settingsLink}`;
	if (server.manageServer) {
		return html`<li>
			<a href="/servers/${server.id}">${server.name}</a>${
				server.manageBridges ? html` · <a href="${minecraft}">Minecraft servers</a>` : ''
			}${accountsLink}${collectionsLinks}
		</li>`;
	}
	if (server.manageBridges) {
		return html`<li>
			<a href="${minecraft}">${server.name}</a> (Minecraft servers)${accountsLink}${collectionsLinks}
		</li>`;
	}
	if (accounts) {
		return html`<li><a href="${accounts}">${server.name}</a> (My Minecraft accounts)${collectionsLinks}</li>`;
	}
	return html`<li><a href="${collections}">${server.name}</a> (Collections)${settingsLink}</li>`;
}

export function serversPage(servers: ServerListItem[]): Page {
	return layout(
		'Your servers',
		html`<h1>Your servers</h1>
			${
				servers.length === 0
					? html`<p>
							No servers to show. This lists the servers the bot is in where you have Manage Server, may manage its
							Minecraft servers (the server's owner, or members with the role they allow), can link your Minecraft
							account to a Minecraft server it has, or can open a collection it has.
						</p>`
					: html`<ul>
							${servers.map(serverItem)}
						</ul>`
			}
			<p><a href="/">Back to the dashboard</a></p>`,
	);
}

/** A server's reminder as its page shows it. `channelName` is null for a channel the bot can't see. */
export interface ReminderView {
	label: string;
	channelId: string;
	channelName: string | null;
	intervalMinutes: number;
	message: string;
	embed: boolean;
	state: ReminderState;
}

export interface ServerReminders {
	masterEnabled: boolean;
	reminders: ReminderView[];
	max: number;
	now: number;
}

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

function interval(minutes: number): string {
	return minutes % 60 === 0 ? plural(minutes / 60, 'hour') : plural(minutes, 'minute');
}

// Worked out on the server, as the pages run no scripts to show it in the
// visitor's own time zone; the exact time, in UTC, is the element's tooltip.
// Pages aren't cached (no-store), so it's as of the page load.
function fromNow(at: number, now: number): Page {
	const minutes = Math.round((at - now) / 60_000);
	const text =
		minutes < 1
			? 'in under a minute'
			: minutes < 120
				? `in ${plural(minutes, 'minute')}`
				: minutes < 48 * 60
					? `in ${plural(Math.round(minutes / 60), 'hour')}`
					: `in ${plural(Math.round(minutes / (24 * 60)), 'day')}`;
	const iso = new Date(at).toISOString();
	return html`<time datetime="${iso}" title="${iso.slice(0, 16).replace('T', ' ')} UTC">${text}</time>`;
}

function stateText(state: ReminderState, now: number): Page | string {
	switch (state.kind) {
		case 'paused':
			return "Paused: this server's reminders are off";
		case 'disabled':
			return 'Disabled';
		case 'snoozed':
			return html`Snoozed, next ${fromNow(state.at, now)}`;
		case 'due':
			return 'Due on the next check';
		case 'scheduled':
			return html`Next ${fromNow(state.at, now)}`;
	}
}

function reminderItem(reminder: ReminderView, now: number): Page {
	const channel =
		reminder.channelName === null
			? html`a channel the bot can't see (ID ${reminder.channelId})`
			: html`#${reminder.channelName}`;
	// The setting, not what Discord gets: a message with a link, or a channel
	// without Embed Links, is still sent as plain text (reminderMessage.ts).
	const format = reminder.embed ? 'set to an embed' : 'set to plain text';
	return html`<li>
		<h2>${reminder.label}</h2>
		<p>Every ${interval(reminder.intervalMinutes)} in ${channel}, ${format}.</p>
		<p>${stateText(reminder.state, now)}.</p>
		<blockquote>${reminder.message}</blockquote>
	</li>`;
}

/** A server's reminders, read-only: changing them is /reminder's, in Discord. */
export function serverPage(server: { name: string }, view: ServerReminders): Page {
	return layout(
		server.name,
		html`<h1>${server.name}</h1>
			<p>
				${
					view.masterEnabled
						? 'Reminders are on for this server.'
						: 'Reminders are off for this server (/reminder master), so none are sent.'
				}
				${plural(view.reminders.length, 'reminder')} of ${view.max}. Change them with
				<code>/reminder</code> in Discord.
			</p>
			${
				view.reminders.length === 0
					? html`<p>No reminders yet. Use <code>/reminder create</code> in Discord to add one.</p>`
					: html`<ul>
							${view.reminders.map((reminder) => reminderItem(reminder, view.now))}
						</ul>`
			}
			<p><a href="/servers">Your servers</a></p>`,
	);
}

/** A bridge as the Minecraft page shows it. A channel's `name` is null for one the bot can't see. */
export interface BridgeView {
	id: string;
	serverName: string;
	chat: { id: string; name: string | null };
	alerts: { id: string; name: string | null };
	/** The relay was announced in the chat channel, so its chat goes into the game (decision 0006). */
	announced: boolean;
	/** The Minecraft server's state as its helper last reported it, null for unknown (decision 0015). */
	state: ServerState | null;
}

function channelText(channel: { id: string; name: string | null }): Page {
	return channel.name === null ? html`a channel the bot can't see (ID ${channel.id})` : html`#${channel.name}`;
}

// No time beside it: the helper reports on each change, a join included, so
// when the last report came isn't when the server went up or down.
function serverStateText(state: ServerState | null): string {
	if (state === null) {
		return "Its state is unknown: its helper isn't connected, has only just connected, or is an older version that doesn't report it (update it to see it here).";
	}
	if (state.up === null) return "Its helper is connected but hasn't seen the server start or stop yet.";
	if (!state.up) return 'The server is down.';
	const on =
		state.players.length === 0
			? 'The server is up, with nobody on.'
			: `The server is up, with ${plural(state.players.length, 'player')} on: ${state.players.join(', ')}.`;
	// Its owner has the details, in the alerts channel (decision 0018).
	return state.chat === false
		? `${on} Messages from Discord aren't reaching the game: its alerts channel says why.`
		: on;
}

function bridgeItem(serverId: string, bridge: BridgeView): Page {
	const base = `/servers/${serverId}/minecraft/bridges/${bridge.id}`;
	return html`<li>
		<h2>${bridge.serverName}</h2>
		<p>${serverStateText(bridge.state)}</p>
		<p>Chat in ${channelText(bridge.chat)}, alerts in ${channelText(bridge.alerts)}.</p>
		<p>
			${
				bridge.announced
					? 'Messages posted in its chat channel go into the game.'
					: "Messages posted in its chat channel don't go into the game yet: the bot announces it there when the server's helper first connects."
			}
		</p>
		<p>
			<a href="${base}">Change its settings</a> · <a href="${base}/regenerate">Regenerate its config</a> ·
			<a href="${base}/remove">Remove it</a>
		</p>
	</li>`;
}

/** The allowed role as the page shows it; `name` is null for a role no longer in the server. */
export type AllowedRoleView = { id: string; name: string | null } | null;

function managersText(role: AllowedRoleView): Page | string {
	if (role === null) return "Only the server's owner manages them.";
	if (role.name === null) {
		return html`The server's owner manages them, and members with a role that's no longer in the server (ID ${role.id}),
		so nobody else does.`;
	}
	return html`The server's owner manages them, and members with the role @${role.name}.`;
}

/** A server's Minecraft bridges, for its owner and members with the role they allow. */
/** The server's Minecraft pages, as tabs. */
export type MinecraftTab = 'manage' | 'accounts';

// Tabs across a server's Minecraft pages, each its own URL (the pages run no
// scripts). The managers' tab is left out for a member without the right,
// rather than shown greyed out, as they could never use it (the owner's call);
// with one tab left there's nothing to switch between, so no bar.
function minecraftTabs(server: { id: string; manageBridges: boolean }, current: MinecraftTab): Page | string {
	if (!server.manageBridges) return '';
	const tabs: [MinecraftTab, string, string][] = [
		['manage', `/servers/${server.id}/minecraft`, 'Minecraft servers'],
		['accounts', `/servers/${server.id}/minecraft/accounts`, 'My Minecraft accounts'],
	];
	return html`<nav aria-label="Minecraft">
		<ul>
			${tabs.map(([tab, href, label]) =>
				tab === current
					? html`<li><strong aria-current="page">${label}</strong></li>`
					: html`<li><a href="${href}">${label}</a></li>`,
			)}
		</ul>
	</nav>`;
}

export function minecraftPage(
	server: { id: string; name: string; manageBridges: boolean },
	view: { bridges: BridgeView[]; max: number; allowedRole: AllowedRoleView; isOwner: boolean },
): Page {
	const managers = html`<p>
		${managersText(view.allowedRole)}
		${view.isOwner ? html`<a href="/servers/${server.id}/minecraft/role">Change who may manage them</a>` : ''}
	</p>`;
	return layout(
		`${server.name}: Minecraft servers`,
		html`<h1>${server.name}: Minecraft servers</h1>
			${minecraftTabs(server, 'manage')}
			<p>${plural(view.bridges.length, 'Minecraft server')} of ${view.max} paired with this Discord server.</p>
			${managers}
			${
				view.bridges.length === 0
					? html`<p>No Minecraft servers paired yet.</p>`
					: html`<ul>
							${view.bridges.map((bridge) => bridgeItem(server.id, bridge))}
						</ul>`
			}
			${
				view.bridges.length < view.max
					? html`<p><a href="/servers/${server.id}/minecraft/new">Add a Minecraft server</a></p>`
					: ''
			}
			<p><a href="/servers">Your servers</a></p>`,
	);
}

/** Why a bridge wasn't paired, for the form to say what to fix. */
export type AddBridgeProblem =
	| { reason: 'no-channel' }
	| Exclude<PairingRefusal, { reason: 'not-allowed' | 'bridge-limit' | 'unknown-bridge' | 'bridge-changed' }>;

export type AddBridgeView =
	| { kind: 'limit'; max: number }
	/** The form's one-time token was already used, or has expired. */
	| { kind: 'sent' }
	| {
			kind: 'form';
			/** Used up by the POST, so the form pairs once (formTokens.ts). */
			token: string;
			choices: ChannelChoice[];
			/** What was sent, kept when the form comes back with a problem. */
			values?: { serverName: string; chat: string; alerts: string };
			problem?: AddBridgeProblem;
			/** A channel's name from the bot's cache, null for one it can't see. */
			channelName?: (id: string) => string | null;
	  };

const PERMISSION_NAMES: Record<BotPermission, string> = {
	ViewChannel: 'View Channel',
	ManageWebhooks: 'Manage Webhooks',
	ReadMessageHistory: 'Read Message History',
	AddReactions: 'Add Reactions',
};

function problemText(problem: AddBridgeProblem, channelName: (id: string) => string | null): Page | string {
	const channel = (id: string) => {
		const name = channelName(id);
		return name === null ? html`the channel with ID ${id}` : html`#${name}`;
	};
	switch (problem.reason) {
		case 'no-channel':
			return 'Pick a chat channel and an alerts channel.';
		case 'bad-name':
			return 'The name must be 1 to 80 characters, without "clyde" or "discord" (Discord refuses those in a webhook\'s name).';
		case 'unusable-channel':
			return html`${channel(problem.channelId)} can't be used: pick a text or announcement channel.`;
		case 'member-cant-manage-channel':
			return html`You need View Channel and Manage Webhooks in ${channel(problem.channelId)}.`;
		case 'bot-missing-permissions':
			return html`The bot needs ${problem.missing.map((name) => PERMISSION_NAMES[name]).join(', ')} in
			${channel(problem.channelId)}. Allow them for the bot in the channel's permissions, then try again.`;
		case 'webhook-limit':
			return problem.scope === 'channel'
				? html`${channel(problem.channelId)} already has 15 webhooks, Discord's most for a channel. Delete one in its
					settings (Integrations), or pick another channel.`
				: "This Discord server already has 1000 webhooks, Discord's most for a server. Delete some in Server Settings (Integrations).";
		case 'error':
			return 'Discord or the bot failed, and nothing was paired. Please try again.';
	}
}

function channelOptions(choices: ChannelChoice[], selected: string | undefined): Page {
	return html`<option value="">Pick a channel</option>
		${choices.map(
			(choice) =>
				html`<option value="${choice.id}" ${choice.id === selected ? 'selected' : ''}>#${choice.name}</option>`,
		)}`;
}

/** The form that pairs a Minecraft server, or why it can't. */
export function addBridgePage(server: { id: string; name: string }, view: AddBridgeView): Page {
	const title = `${server.name}: add a Minecraft server`;
	const back = html`<p><a href="/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`;
	if (view.kind === 'sent') {
		return layout(
			title,
			html`<h1>${title}</h1>
				<p>
					That form was already sent, or has expired. If it paired a Minecraft server, it's listed on its Minecraft
					page; otherwise, load the form again.
				</p>
				${back}`,
		);
	}
	if (view.kind === 'limit') {
		return layout(
			title,
			html`<h1>${title}</h1>
				<p>This Discord server already has ${view.max} Minecraft servers paired, the most it may have.</p>
				${back}`,
		);
	}
	const values = view.values;
	return layout(
		title,
		html`<h1>${title}</h1>
			${view.problem ? html`<p role="alert">${problemText(view.problem, view.channelName ?? (() => null))}</p>` : ''}
			${
				view.choices.length === 0
					? html`<p>
							There's no channel to pick: you need View Channel and Manage Webhooks in a text or announcement channel.
						</p>`
					: html`<form method="post" action="/servers/${server.id}/minecraft/new">
							<input type="hidden" name="form" value="${view.token}" />
							<p>
								<label
									>Minecraft server's name, shown on its posts in Discord and in game
									<input name="serverName" required maxlength="80" value="${values?.serverName ?? ''}"
								/></label>
							</p>
							<p>
								<label
									>Chat channel, where game chat is posted and whose messages go into the game
									<select name="chat" required>
										${channelOptions(view.choices, values?.chat)}
									</select></label
								>
							</p>
							<p>
								<label
									>Alerts channel, for the server starting, stopping and crashing (may be the same channel)
									<select name="alerts" required>
										${channelOptions(view.choices, values?.alerts)}
									</select></label
								>
							</p>
							<p>
								The bot needs View Channel and Manage Webhooks in both, and Read Message History and Add Reactions in
								the chat channel. It makes a webhook in each, and reacts ⛔ to messages posted in the chat channel while
								they can't reach the game: the server is down, its helper can't put them in, or its helper isn't
								connected.
							</p>
							<p><button type="submit">Pair</button></p>
						</form>`
			}
			${back}`,
	);
}

// In a read-only box to copy, as the pages run no scripts.
function configBox(config: HelperConfig): Page {
	return html`<p>
		<label>mcbridge.json <textarea readonly rows="16" cols="80">${JSON.stringify(config, null, 2)}</textarea></label>
	</p>`;
}

/**
 * The helper's config, shown once: only the keys derived from its secret are
 * kept, so it can't be shown again.
 */
export function pairedPage(
	server: { id: string; name: string },
	view: { serverName: string; config: HelperConfig },
): Page {
	const title = `${server.name}: ${view.serverName} paired`;
	return layout(
		title,
		html`<h1>${title}</h1>
			<p>
				This is the config for <code>mcbridge</code>, the helper beside the Minecraft server.
				<strong>It's shown only this once.</strong> Save it as <code>mcbridge.json</code>, fill in
				<code>logPath</code> (the server's <code>logs/latest.log</code>), and keep it private (<code>chmod 600</code>):
				anyone with it can post in its channels and receive its chat.
			</p>
			<p>
				Or, once it's saved, run
				<code>npm run mcbridge -- init --server &lt;the server's folder&gt; --config mcbridge.json</code> in the
				repository folder: it fills in <code>logPath</code> and offers to turn on RCON in
				<code>server.properties</code>, which two-way chat needs.
			</p>
			${configBox(view.config)}
			<p>
				Messages posted in the chat channel go into the game once the helper first connects, when the bot announces it
				there. Consider telling the channel beforehand, and saying so in its topic.
			</p>
			<p><a href="/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`,
	);
}

/** A page for a login that didn't complete, or one that isn't there: what happened, and the way back. */
export function messagePage(title: string, message: string): Page {
	return layout(
		title,
		html`<h1>${title}</h1>
			<p>${message}</p>
			<p><a href="/">Back to the dashboard</a></p>`,
	);
}

/** A role the owner may allow to manage the server's bridges. */
export interface RoleChoice {
	id: string;
	name: string;
}

/** Who may manage the bridges besides the owner: one role, or nobody. For the owner alone. */
export function rolePage(
	server: { id: string; name: string },
	view: { choices: RoleChoice[]; current: string | null; problem?: 'unknown-role' },
): Page {
	const title = `${server.name}: who may manage Minecraft servers`;
	return layout(
		title,
		html`<h1>${title}</h1>
			${view.problem ? html`<p role="alert">That role can't be chosen. Pick one from the list.</p>` : ''}
			<p>
				As the server's owner, you always may. Members with the role you choose here may too: pair Minecraft servers,
				change their settings, and remove them.
			</p>
			<p>
				Anyone who can give members that role (Manage Roles, with a higher role of their own) can make themselves a
				manager, so choose one only trusted members can give.
			</p>
			${
				view.current !== null && !view.choices.some((choice) => choice.id === view.current)
					? html`<p>
							The role chosen before is no longer in the server (ID ${view.current}), so nobody but you manages them.
							Saving without picking another clears it.
						</p>`
					: ''
			}
			<form method="post" action="/servers/${server.id}/minecraft/role">
				<p>
					<label
						>Role
						<select name="role">
							<option value="" ${view.current === null ? 'selected' : ''}>Nobody else: only the owner</option>
							${view.choices.map(
								(choice) =>
									html`<option value="${choice.id}" ${choice.id === view.current ? 'selected' : ''}>
										@${choice.name}
									</option>`,
							)}
						</select></label
					>
				</p>
				<p><button type="submit">Save</button></p>
			</form>
			<p><a href="/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`,
	);
}

/** An old webhook Discord wouldn't delete; `channel.name` is null for a channel the bot can't see. */
export interface UndeletedWebhookView {
	channel: { id: string; name: string | null };
	webhookId: string;
}

// It still posts for anyone with the old config, so it's named for the
// manager to delete by hand.
function undeletedText(webhooks: UndeletedWebhookView[]): Page | string {
	if (webhooks.length === 0) return '';
	return html`<p role="alert">
			Discord wouldn't delete ${webhooks.length === 1 ? 'an old webhook' : 'these old webhooks'}, so anyone with the old
			config can still post through ${webhooks.length === 1 ? 'it' : 'them'}. Delete
			${webhooks.length === 1 ? 'it' : 'them'} in the channel's settings, under Integrations, then Webhooks:
		</p>
		<ul>
			${webhooks.map((webhook) => html`<li>ID ${webhook.webhookId} in ${channelText(webhook.channel)}</li>`)}
		</ul>`;
}

/** Why a bridge's config wasn't regenerated, for the page to say what to fix. */
export type RegenerateProblem = Exclude<
	PairingRefusal,
	{ reason: 'not-allowed' | 'unknown-bridge' | 'bad-name' | 'bridge-limit' }
>;

function regenerateProblemText(problem: RegenerateProblem, channelName: (id: string) => string | null): Page | string {
	const channel = (id: string) => {
		const name = channelName(id);
		return name === null ? html`the channel with ID ${id}` : html`#${name}`;
	};
	switch (problem.reason) {
		case 'unusable-channel':
			return html`${channel(problem.channelId)} is gone, or no longer a text or announcement channel, so nothing was
			regenerated. Remove this Minecraft server and pair it again with another channel.`;
		case 'webhook-limit':
			if (problem.scope === 'server') return problemText(problem, channelName);
			return html`${channel(problem.channelId)} already has 15 webhooks, Discord's most for a channel, and the new one
			is made before the old one is deleted. Delete one in its settings (Integrations), then try again.`;
		case 'bridge-changed':
			return 'Its channels changed meanwhile, and nothing was regenerated. Please try again.';
		case 'error':
			return 'Discord or the bot failed, and nothing was regenerated: the old config still works. Please try again.';
		default:
			return problemText(problem, channelName);
	}
}

export type RegenerateView =
	/** The form's one-time token was already used, or has expired. */
	| { kind: 'sent' }
	| {
			kind: 'confirm';
			bridge: { id: string; serverName: string };
			/** Used up by the POST, so the form regenerates once (formTokens.ts). */
			token: string;
			problem?: RegenerateProblem;
			/** A channel's name from the bot's cache, null for one it can't see. */
			channelName?: (id: string) => string | null;
	  };

/** Asks before regenerating a bridge's config, which stops its helper until the new one is in place. */
export function regeneratePage(server: { id: string; name: string }, view: RegenerateView): Page {
	const back = html`<p><a href="/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`;
	if (view.kind === 'sent') {
		const title = `${server.name}: regenerate a config`;
		return layout(
			title,
			html`<h1>${title}</h1>
				<p>
					That form was already sent, or has expired. If it regenerated the config, the old one no longer works and the
					new one was shown only once: regenerate it again to get a config that works.
				</p>
				${back}`,
		);
	}
	const title = `${server.name}: regenerate ${view.bridge.serverName}'s config`;
	const action = `/servers/${server.id}/minecraft/bridges/${view.bridge.id}/regenerate`;
	return layout(
		title,
		html`<h1>${title}</h1>
			${
				view.problem
					? html`<p role="alert">${regenerateProblemText(view.problem, view.channelName ?? (() => null))}</p>`
					: ''
			}
			<p>
				Do this if its <code>mcbridge.json</code> may have leaked: anyone with it can post in its channels and receive
				its chat. Regenerating replaces the config's secret and both webhooks, and deletes the old webhooks, so the old
				config stops working at once.
			</p>
			<p>
				Its helper stops posting in Discord and reaching the bot until you put the new config in place and restart it.
				The new config is shown only once.
			</p>
			<form method="post" action="${action}">
				<input type="hidden" name="form" value="${view.token}" />
				<p><button type="submit">Regenerate</button></p>
			</form>
			${back}`,
	);
}

/** A bridge's new config, shown once, and any old webhook Discord kept. */
export function regeneratedPage(
	server: { id: string; name: string },
	view: { serverName: string; config: HelperConfig; undeleted: UndeletedWebhookView[] },
): Page {
	const title = `${server.name}: ${view.serverName}'s config regenerated`;
	return layout(
		title,
		html`<h1>${title}</h1>
			${undeletedText(view.undeleted)}
			<p>
				The old config no longer works. <strong>This one is shown only this once.</strong> In the helper's
				<code>mcbridge.json</code>, replace <code>webhooks</code> and <code>bot</code> with these, keeping the rest,
				then restart <code>mcbridge</code>.
			</p>
			${configBox(view.config)}
			<p><a href="/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`,
	);
}

/** A bridge's settings as its form shows them: saved, or as sent when some were refused. */
export interface SettingsValues {
	serverName: string;
	prefix: string;
	colour: string;
	/** '' leaves it to the helper's config. */
	defaultPicture: string;
	hiddenPosts: readonly PostKind[];
	/** What the bot does with chat posted while the server is down (decision 0017), as the form has it. */
	down: { reactions: boolean; notice: boolean; noticeGapMinutes: string; emoji: string };
}

const POST_LABELS: Record<PostKind, string> = {
	status: "The server starting and stopping (off, nothing says that chat from Discord waits while it's down)",
	joins: 'Players joining',
	leaves: 'Players leaving',
	deaths: "Players' deaths",
	'named-deaths': 'Deaths of mobs with a name (pets, name-tagged mobs)',
	advancements: 'Advancements, challenges and goals',
	say: 'Announcements made with /say',
	me: 'Actions with /me',
};

const REFUSED_TEXT: Record<SettingsField, string> = {
	serverName:
		'The name must be 1 to 80 characters, without "clyde" or "discord" (Discord refuses those in a webhook\'s name).',
	prefix:
		'The prefix must be 1 to 24 characters: letters A to Z, digits, spaces and [ ] ( ) { } - . : | * # ! ~, starting with one of those symbols, and not [Not Secure].',
	colour:
		'The colour must be a hex colour, like #5865F2, or one of Minecraft’s colour names, like gold or dark_aqua (with an underscore).',
	defaultPicture: 'Pick a picture from the list.',
	downNoticeGapMinutes: `The time between two "server is down" posts must be a whole number of minutes, from ${MIN_DOWN_NOTICE_GAP_MINUTES} to ${MAX_DOWN_NOTICE_GAP_MINUTES} (a day).`,
	downEmoji: "The reaction must be one standard emoji, like ⛔ or 🚫 (not a server's own emoji).",
};

const PICTURE_CHOICES = [
	['', "As the helper's config says (a generated picture if it says nothing)"],
	['generated', 'A generated picture, the same one for a player each time'],
	['skin', "The player's skin's face (a generated picture on an offline-mode server)"],
	['none', "None: the webhook's own picture"],
] as const;

// A player's own picture: the generated ones by number, as the helper names them.
const PLAYER_PICTURE_CHOICES: readonly (readonly [string, string])[] = [
	['generated', 'A generated picture, picked by their name'],
	...Array.from({ length: GENERATED_AVATARS }, (_, i) => [`generated:${i}`, `Generated picture ${i + 1}`] as const),
	['skin', "Their skin's face (a generated picture on an offline-mode server)"],
	['none', "None: the webhook's own picture"],
];
const PLAYER_PICTURE_LABELS: ReadonlyMap<string, string> = new Map(PLAYER_PICTURE_CHOICES);

/** Why a player's picture wasn't saved: a field the helper would refuse, or the bridge has the most. */
export type PictureProblem = PictureField | 'limit';

export interface BridgeSettingsView {
	bridge: { id: string; serverName: string };
	/** What the bot lacks in the chat channel to react while the server is down (decision 0015). */
	missingToMark: BotPermission[];
	/** The saved reaction, for the page to name. */
	markEmoji: string;
	/** Discord refused the saved reaction as unknown, so ⛔ stands in (decision 0017). */
	markEmojiUnknown: boolean;
	values: SettingsValues;
	refused?: SettingsField[];
	/** The pictures set for players, by name. */
	pictures: { name: string; picture: string }[];
	maxPictures: number;
	/** A player's picture as sent, when it wasn't saved. */
	pictureForm?: { values: { name: string; picture: string }; refused: PictureProblem[] };
	/** Members' links to players, by name. */
	links: LinkView[];
}

export interface LinkView {
	name: string;
	userId: string;
	/** The member as the bot last saw them, or null when it hasn't since it started. */
	member: { displayName: string; username: string } | null;
	linkedAt: number;
}

function linkedOn(at: number): Page {
	const iso = new Date(at).toISOString();
	return html`<time datetime="${iso}" title="${iso.slice(0, 16).replace('T', ' ')} UTC">${iso.slice(0, 10)}</time>`;
}

function pictureProblemText(problem: PictureProblem, max: number): string {
	switch (problem) {
		case 'name':
			return 'A player’s name is 1 to 16 letters A to Z, digits or underscores, as in Minecraft.';
		case 'picture':
			return 'Pick a picture from the list.';
		case 'limit':
			return `A Minecraft server can have pictures for at most ${max} players. Remove one to add another.`;
	}
}

/** A bridge's settings, which its helper applies when the bot sends them. */
export function bridgeSettingsPage(server: { id: string; name: string }, view: BridgeSettingsView): Page {
	const title = `${server.name}: ${view.bridge.serverName}'s settings`;
	const values = view.values;
	const refused = view.refused ?? [];
	const picturesAction = `/servers/${server.id}/minecraft/bridges/${view.bridge.id}/pictures`;
	const pictureForm = view.pictureForm;
	const linksAction = `/servers/${server.id}/minecraft/bridges/${view.bridge.id}/links/remove`;
	return layout(
		title,
		html`<h1>${title}</h1>
			${
				refused.length > 0
					? html`<div role="alert">
							<p>Nothing was saved:</p>
							<ul>
								${refused.map((field) => html`<li>${REFUSED_TEXT[field]}</li>`)}
							</ul>
						</div>`
					: ''
			}
			${
				view.markEmojiUnknown
					? html`<p role="alert">
							Discord doesn't know ${view.markEmoji} as an emoji, so the bot reacts ⛔ instead. Pick another one below.
						</p>`
					: ''
			}
			${
				view.missingToMark.length > 0
					? html`<p role="alert">
							The bot needs ${view.missingToMark.map((name) => PERMISSION_NAMES[name]).join(' and ')} in its chat
							channel to react ${view.markEmoji} to messages posted there while they can't reach the game (the server is
							down, its helper can't put them in, or its helper isn't connected). Allow
							${view.missingToMark.length === 1 ? 'it' : 'them'} for the bot in the channel's permissions. If the bot
							was already refused there, the ${view.markEmoji} comes back within 10 minutes.
						</p>`
					: ''
			}
			<p>
				Its helper applies these as soon as it's connected to the bot, over its <code>mcbridge.json</code>'s name and
				picture and the default prefix and colour, and keeps them for when the bot is away.
			</p>
			<form method="post" action="/servers/${server.id}/minecraft/bridges/${view.bridge.id}">
				<p>
					<label
						>Name, shown in its alerts in Discord and as the sender of posts that can't use a player's name
						<input name="serverName" required maxlength="80" value="${values.serverName}"
					/></label>
				</p>
				<p>
					<label
						>Prefix, shown in game before each message from Discord, like [Discord]
						<input name="prefix" required maxlength="24" value="${values.prefix}"
					/></label>
				</p>
				<p>
					<label
						>Colour of that prefix in game: a hex colour, like #5865F2, or a Minecraft colour name, like gold or
						dark_aqua <input name="colour" required maxlength="12" value="${values.colour}"
					/></label>
				</p>
				<p>
					<label
						>Players' picture in Discord, for players without one of their own
						<select name="defaultPicture">
							${PICTURE_CHOICES.map(
								([value, label]) =>
									html`<option value="${value}" ${value === values.defaultPicture ? 'selected' : ''}>${label}</option>`,
							)}
						</select></label
					>
				</p>
				<fieldset>
					<legend>Posted in its chat channel, besides chat (alerts have their own channel)</legend>
					<input type="hidden" name="posts" value="1" />
					${POST_KINDS.map(
						(kind) =>
							html`<p>
								<label
									><input type="checkbox" name="post-${kind}" ${values.hiddenPosts.includes(kind) ? '' : 'checked'} />
									${POST_LABELS[kind]}</label
								>
							</p>`,
					)}
				</fieldset>
				<fieldset>
					<legend>
						While messages posted in its chat channel can't reach the game (the server is down, its helper can't put
						them in through RCON, or its helper hasn't been connected to the bot for a minute or more)
					</legend>
					<input type="hidden" name="down" value="1" />
					<p>
						<label
							><input type="checkbox" name="downReactions" ${values.down.reactions ? 'checked' : ''} /> React to each
							message posted there</label
						>
					</p>
					<p>
						<label
							>With this emoji
							<input name="downEmoji" maxlength="32" value="${values.down.emoji}" />
						</label>
					</p>
					<p>
						<label
							><input type="checkbox" name="downNotice" ${values.down.notice ? 'checked' : ''} /> Say in the channel
							that they can't reach the game, and why, at the first message posted there while it is</label
						>
					</p>
					<p>
						<label
							>At most once every
							<input
								type="number"
								name="downNoticeGapMinutes"
								required
								min="${MIN_DOWN_NOTICE_GAP_MINUTES}"
								max="${MAX_DOWN_NOTICE_GAP_MINUTES}"
								value="${values.down.noticeGapMinutes}"
							/>
							minutes, however often that happens</label
						>
					</p>
				</fieldset>
				<p><button type="submit">Save</button></p>
			</form>
			<h2>Pictures for players</h2>
			<p>
				A player listed here gets their picture instead of the one above, over any the helper's config sets for them,
				unless they've linked their account and chosen their own. At most ${view.maxPictures} players.
			</p>
			${
				view.pictures.length > 0
					? html`<table>
							<thead>
								<tr>
									<th>Player</th>
									<th>Picture</th>
									<th></th>
								</tr>
							</thead>
							<tbody>
								${view.pictures.map(
									({ name, picture }) =>
										html`<tr>
											<td>${name}</td>
											<td>${PLAYER_PICTURE_LABELS.get(picture) ?? picture}</td>
											<td>
												<form method="post" action="${picturesAction}">
													<input type="hidden" name="name" value="${name}" />
													<input type="hidden" name="picture" value="" />
													<button type="submit">Remove</button>
												</form>
											</td>
										</tr>`,
								)}
							</tbody>
						</table>`
					: html`<p>None yet.</p>`
			}
			${
				pictureForm
					? html`<div role="alert">
							<p>That picture wasn't saved:</p>
							<ul>
								${pictureForm.refused.map((problem) => html`<li>${pictureProblemText(problem, view.maxPictures)}</li>`)}
							</ul>
						</div>`
					: ''
			}
			<form method="post" action="${picturesAction}">
				<p>
					<label
						>Player's Minecraft name
						<input name="name" required maxlength="16" value="${pictureForm?.values.name ?? ''}"
					/></label>
				</p>
				<p>
					<label
						>Their picture
						<select name="picture">
							${PLAYER_PICTURE_CHOICES.map(
								([value, label]) =>
									html`<option value="${value}" ${value === pictureForm?.values.picture ? 'selected' : ''}>
										${label}
									</option>`,
							)}
						</select></label
					>
				</p>
				<p><button type="submit">Set their picture</button></p>
			</form>
			<h2>Linked players</h2>
			<p>
				Members who proved a Minecraft name is theirs by typing a code in game. Removing a link puts that player back on
				the pictures above; they can link again.
			</p>
			${
				view.links.length > 0
					? html`<table>
							<thead>
								<tr>
									<th>Player</th>
									<th>Discord member</th>
									<th>Discord user ID</th>
									<th>Linked</th>
									<th></th>
								</tr>
							</thead>
							<tbody>
								${view.links.map(
									({ name, userId, member, linkedAt }) =>
										html`<tr>
											<td>${name}</td>
											<td>
												${member ? `${member.displayName} (@${member.username})` : 'Not seen since the bot last restarted'}
											</td>
											<td>${userId}</td>
											<td>${linkedOn(linkedAt)}</td>
											<td>
												<form method="post" action="${linksAction}">
													<input type="hidden" name="name" value="${name}" />
													<button type="submit">Remove</button>
												</form>
											</td>
										</tr>`,
								)}
							</tbody>
						</table>`
					: html`<p>No one has linked a player yet.</p>`
			}
			<p><a href="/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`,
	);
}

export type RemoveView =
	| { kind: 'confirm'; bridge: { id: string; serverName: string }; problem?: 'error' }
	/** Removed, but Discord kept a webhook, which the manager deletes by hand. */
	| { kind: 'removed'; serverName: string; undeleted: UndeletedWebhookView[] };

/** Asks before removing a bridge, or says what Discord left behind. */
export function removePage(server: { id: string; name: string }, view: RemoveView): Page {
	const back = html`<p><a href="/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`;
	if (view.kind === 'removed') {
		const title = `${server.name}: ${view.serverName} removed`;
		return layout(
			title,
			html`<h1>${title}</h1>
				${undeletedText(view.undeleted)} ${back}`,
		);
	}
	const title = `${server.name}: remove ${view.bridge.serverName}`;
	return layout(
		title,
		html`<h1>${title}</h1>
			${view.problem ? html`<p role="alert">The bot failed, and nothing was removed. Please try again.</p>` : ''}
			<p>
				Removing it deletes its two webhooks, every member's link to a player on it, and the pictures set for its
				players. Its helper stops posting in Discord and reaching the bot, and messages in its chat channel stop going
				into the game. This can't be undone: pairing it again makes a new config.
			</p>
			<form method="post" action="/servers/${server.id}/minecraft/bridges/${view.bridge.id}/remove">
				<p><button type="submit">Remove</button></p>
			</form>
			${back}`,
	);
}

/** Why a code wasn't given. */
export type CodeProblem = 'name' | 'bridge' | 'too-many';
/** Why a linked name's picture wasn't saved: a choice not offered, or a link that isn't (or is no longer) theirs. */
export type LinkPictureProblem = 'picture' | 'link';

/** The pictures a linked member may choose, in the order offered. */
export const LINK_PICTURES: readonly LinkPicture[] = ['discord', 'skin', 'generated', 'default'];

/** Where the generated pictures are served: the dashboard's own copies, as its CSP allows images only from listed places. */
export function generatedPicturePath(index: number): string {
	return `/pictures/generated/${index}.png`;
}

/** A link code just given, as the page shows it. */
export interface AccountsCode {
	code: string;
	player: string;
	serverName: string;
	minutes: number;
}

/** A member's own links on a server's bridges, and the form to link another. */
export interface AccountsView {
	bridges: { id: string; serverName: string }[];
	links: {
		bridgeId: string;
		serverName: string;
		name: string;
		uuid: string;
		linkedAt: number;
		picture: LinkPicture;
		/** What `default` gives this player: the bridge's picture for them, else its default; null leaves it to the helper's config. */
		serverPicture: PlayerPicture | DefaultPicture | null;
	}[];
	/** The member's picture in this server, for the `discord` preview. */
	avatarUrl: string;
	/** Skin previews load from mc-heads.net, so only once the member asks (the owner's call, 2026-11-30). */
	showSkins: boolean;
	/** A code just given, shown once on the page the form redirects to. */
	code?: AccountsCode;
	/** The page was asked for a code already shown, or run out: a refresh of it, which gives no new one. */
	codeGone?: boolean;
	form?: { values: { bridge: string; name: string }; problem: CodeProblem };
	pictureProblem?: LinkPictureProblem;
}

function linkPictureName(picture: LinkPicture): string {
	switch (picture) {
		case 'discord':
			return 'Your Discord picture';
		case 'skin':
			return 'Your skin’s face';
		case 'generated':
			return 'A generated picture';
		case 'default':
			return 'The Minecraft server’s choice';
	}
}

function preview(src: string): Page {
	return html`<img src="${src}" alt="" width="64" height="64" />`;
}

// A skin's preview only once asked for: it loads from mc-heads.net, which then
// sees the member's IP address and the account's UUID.
function skinPreview(uuidOrName: string, showSkins: boolean): Page | string {
	return showSkins ? preview(skinUrl(uuidOrName)) : '(preview not loaded)';
}

/** What `default` gives a player, as the helper's avatarFor would. */
function serverPictureText(link: AccountsView['links'][number], showSkins: boolean): Page | string {
	const picture = link.serverPicture;
	if (picture === null) return 'set in the Minecraft server’s own config';
	if (picture === 'none') return 'no picture (the webhook’s own)';
	if (picture === 'skin') return html`your skin’s face ${skinPreview(link.uuid, showSkins)}`;
	const index = picture === 'generated' ? hashName(link.name) : Number(picture.slice('generated:'.length));
	return html`a generated picture ${preview(generatedPicturePath(index))}`;
}

function linkPictureOption(
	link: AccountsView['links'][number],
	picture: LinkPicture,
	view: AccountsView,
): Page | string {
	switch (picture) {
		case 'discord':
			return preview(view.avatarUrl);
		case 'skin':
			return skinPreview(link.uuid, view.showSkins);
		case 'generated':
			return preview(generatedPicturePath(hashName(link.name)));
		case 'default':
			return html`(${serverPictureText(link, view.showSkins)})`;
	}
}

function linkPictureProblemText(problem: LinkPictureProblem): string {
	switch (problem) {
		case 'picture':
			return 'Pick one of the pictures listed.';
		case 'link':
			return 'That Minecraft account isn’t linked to you here any more.';
	}
}

function codeProblemText(problem: CodeProblem): string {
	switch (problem) {
		case 'name':
			return 'A Minecraft name is 1 to 16 letters A to Z, digits or underscores.';
		case 'bridge':
			return 'Pick one of the Minecraft servers listed.';
		case 'too-many':
			return 'You’ve asked for several codes in the last few minutes. Wait a few minutes, then try again.';
	}
}

// One form per linked name, each choice with its preview. The pages run no
// scripts, so loading skin previews is a link to the same page asking for them.
function linkPicturesSection(base: string, view: AccountsView): Page {
	return html`<h2 id="pictures">Pictures in Discord</h2>
		<p>Choose the picture shown beside your chat from each Minecraft account in Discord.</p>
		${view.pictureProblem ? html`<p role="alert">${linkPictureProblemText(view.pictureProblem)}</p>` : ''}
		<p>
			${
				view.showSkins
					? html`<a href="${base}#pictures">Hide skin previews</a>`
					: html`<a href="${base}?skins=show#pictures">Show skin previews</a> (they load from mc-heads.net, which then
							sees your IP address and these accounts)`
			}
		</p>
		${view.links.map(
			(link) =>
				html`<form method="post" action="${base}/picture">
					<fieldset>
						<legend>${link.name} on ${link.serverName}</legend>
						<input type="hidden" name="bridge" value="${link.bridgeId}" />
						<input type="hidden" name="name" value="${link.name}" />
						${view.showSkins ? html`<input type="hidden" name="skins" value="show" />` : ''}
						${LINK_PICTURES.map(
							(picture) =>
								html`<p>
									<label
										><input
											type="radio"
											name="picture"
											value="${picture}"
											${picture === link.picture ? 'checked' : ''}
										/>
										${linkPictureName(picture)} ${linkPictureOption(link, picture, view)}</label
									>
								</p>`,
						)}
						<p><button type="submit">Save</button></p>
					</fieldset>
				</form>`,
		)}`;
}

/** My Minecraft accounts: any member's page, for linking their own Minecraft names (decision 0007). */
export function accountsPage(server: { id: string; name: string; manageBridges: boolean }, view: AccountsView): Page {
	const title = `${server.name}: My Minecraft accounts`;
	const base = `/servers/${server.id}/minecraft/accounts`;
	const values = view.form?.values;
	const only = view.bridges.length === 1 ? view.bridges[0] : undefined;
	return layout(
		title,
		html`<h1>${title}</h1>
			${minecraftTabs(server, 'accounts')}
			${
				view.code
					? html`<p role="status">
							Type <code>!link ${view.code.code}</code> in chat on <strong>${view.code.serverName}</strong>, logged in
							as ${view.code.player}, within ${view.code.minutes} minutes. It works once; if it runs out, get another
							here.
						</p>`
					: view.codeGone
						? html`<p role="status">
								That code was shown once and isn't shown again. If you didn't note it, get another below.
							</p>`
						: ''
			}
			<h2>Linked accounts</h2>
			${
				view.links.length > 0
					? html`<table>
							<thead>
								<tr>
									<th>Player</th>
									<th>Minecraft server</th>
									<th>Linked</th>
									<th>Picture in Discord</th>
									<th></th>
								</tr>
							</thead>
							<tbody>
								${view.links.map(
									(link) =>
										html`<tr>
											<td>${link.name}</td>
											<td>${link.serverName}</td>
											<td>${linkedOn(link.linkedAt)}</td>
											<td>${linkPictureName(link.picture)}</td>
											<td>
												<form method="post" action="${base}/unlink">
													<input type="hidden" name="bridge" value="${link.bridgeId}" />
													<input type="hidden" name="name" value="${link.name}" />
													<button type="submit">Unlink</button>
												</form>
											</td>
										</tr>`,
								)}
							</tbody>
						</table>`
					: html`<p>You haven't linked a Minecraft account here yet.</p>`
			}
			${view.links.length > 0 ? linkPicturesSection(base, view) : ''}
			<h2>Link an account</h2>
			${
				view.bridges.length === 0
					? html`<p>This server has no Minecraft servers paired with the bot.</p>`
					: html`<p>
								You prove a Minecraft name is yours by typing a code in that Minecraft server's chat while logged in as
								it. The server must be in online mode. Linking a name someone else had linked moves it to you.
							</p>
							${view.form ? html`<p role="alert">${codeProblemText(view.form.problem)}</p>` : ''}
							<form method="post" action="${base}/code">
								${
									only
										? html`<p>On <strong>${only.serverName}</strong></p>
												<input type="hidden" name="bridge" value="${only.id}" />`
										: html`<p>
												<label
													>Minecraft server
													<select name="bridge">
														${view.bridges.map(
															(bridge) =>
																html`<option value="${bridge.id}" ${bridge.id === values?.bridge ? 'selected' : ''}>
																	${bridge.serverName}
																</option>`,
														)}
													</select></label
												>
											</p>`
								}
								<p>
									<label
										>Your Minecraft name <input name="name" required maxlength="16" value="${values?.name ?? ''}"
									/></label>
								</p>
								<p><button type="submit">Get a code</button></p>
							</form>`
			}
			<p><a href="/servers">Back to your servers</a></p>`,
	);
}
