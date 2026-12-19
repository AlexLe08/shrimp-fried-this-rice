import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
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
