import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { PictureField } from '../minecraft/bridgeSettings.ts';
import { GENERATED_AVATARS } from '../minecraft/bridge/avatars.ts';
import type { BotPermission, HelperConfig, PairingRefusal } from '../minecraft/pairing.ts';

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

function channelText(channel: { id: string; name: string | null }): Page {
	return channel.name === null ? html`a channel the bot can't see (ID ${channel.id})` : html`#${channel.name}`;
}

/** The refusals regenerating shares with pairing, worded here for the regenerate page until it moves (P9). */
type AddBridgeProblem = Exclude<
	PairingRefusal,
	{ reason: 'not-allowed' | 'bridge-limit' | 'unknown-bridge' | 'bridge-changed' }
>;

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

// In a read-only box to copy, as the pages run no scripts.
function configBox(config: HelperConfig): Page {
	return html`<p>
		<label>mcbridge.json <textarea readonly rows="16" cols="80">${JSON.stringify(config, null, 2)}</textarea></label>
	</p>`;
}

/** A page for a login that didn't complete, or one that isn't there: what happened, and the way back. */
export function messagePage(title: string, message: string): Page {
	return layout(
		title,
		html`<h1>${title}</h1>
			<p>${message}</p>
			<p><a href="/app/">Back to the dashboard</a></p>`,
	);
}

/** A role offered for a setting: not @everyone, nor one an integration holds. */
export interface RoleChoice {
	id: string;
	name: string;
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
	const back = html`<p><a href="/app/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`;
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
			<p><a href="/app/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`,
	);
}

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

/** A bridge's players' pictures and members' links; its settings are `/app`'s (decision 0038, P7). */
export interface BridgePlayersView {
	bridge: { id: string; serverName: string };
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

/** A bridge's players' pictures and members' links, until they move to `/app` (decision 0038, P8). */
export function bridgePlayersPage(server: { id: string; name: string }, view: BridgePlayersView): Page {
	const title = `${server.name}: ${view.bridge.serverName}'s players`;
	const picturesAction = `/servers/${server.id}/minecraft/bridges/${view.bridge.id}/pictures`;
	const pictureForm = view.pictureForm;
	const linksAction = `/servers/${server.id}/minecraft/bridges/${view.bridge.id}/links/remove`;
	return layout(
		title,
		html`<h1>${title}</h1>
			<p>
				Its name, prefix, colour, default picture and posts are on
				<a href="/app/servers/${server.id}/minecraft/bridges/${view.bridge.id}">its settings page</a>.
			</p>
			<h2>Pictures for players</h2>
			<p>
				A player listed here gets their picture instead of the default on its settings page, over any the helper's
				config sets for them, unless they've linked their account and chosen their own. At most ${view.maxPictures}
				players.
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
			<p><a href="/app/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`,
	);
}

export type RemoveView =
	| { kind: 'confirm'; bridge: { id: string; serverName: string }; problem?: 'error' }
	/** Removed, but Discord kept a webhook, which the manager deletes by hand. */
	| { kind: 'removed'; serverName: string; undeleted: UndeletedWebhookView[] };

/** Asks before removing a bridge, or says what Discord left behind. */
export function removePage(server: { id: string; name: string }, view: RemoveView): Page {
	const back = html`<p><a href="/app/servers/${server.id}/minecraft">Back to its Minecraft servers</a></p>`;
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

/** Where the generated pictures are served: the dashboard's own copies, as its CSP allows images only from listed places. */
export function generatedPicturePath(index: number): string {
	return `/pictures/generated/${index}.png`;
}
