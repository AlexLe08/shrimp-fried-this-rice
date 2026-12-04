import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Collection, MessageType, RESTJSONErrorCodes, type Message } from 'discord.js';
import { __resetForTests } from '../../src/core/database.ts';
import { ANNOUNCEMENT_RETRY_MS, postWithWebhook } from '../../src/minecraft/announcement.ts';
import { DOWN_MARK, REFUSED_RETRY_MS, __resetDownMarksForTests, downMarkText } from '../../src/minecraft/downMark.ts';
import { AWAY_AFTER_START_MS, HelperHub, LEASE_MS } from '../../src/minecraft/helperHub.ts';
import { relayMessage } from '../../src/minecraft/relay.ts';
import {
	markBridgeAnnounced,
	replaceBridgeConnection,
	updateBridgeSettings,
	type DownMarkSettings,
	type MinecraftBridge,
} from '../../src/minecraft/storage.ts';
import { discordError } from '../mocks.ts';
import { testBridge } from './testBridge.ts';

// Every ⛔ Discord takes may post the explanation (decision 0016) through
// the bridge's webhook, which mustn't reach Discord from a test.
vi.mock('../../src/minecraft/announcement.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/minecraft/announcement.ts')>()),
	postWithWebhook: vi.fn(),
}));
const posted = vi.mocked(postWithWebhook);

let time = 1_000_000;
let hub: HelperHub;

beforeEach(() => {
	__resetForTests();
	__resetDownMarksForTests();
	hub = new HelperHub(() => time);
	posted.mockReset().mockResolvedValue('posted-id');
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function bridgeIn(chatChannelId = 'chat') {
	const bridge = testBridge({ chat: { channelId: chatChannelId } });
	markBridgeAnnounced(bridge.id, chatChannelId);
	return bridge;
}

function reported(bridge: MinecraftBridge, up: boolean | null) {
	expect(hub.reportState(bridge.id, hub.connect(bridge.id), { up, players: [] }, time)).toBe('kept');
}

let nextId = 1_300_000_000_000_000_000n;

// The reaction isn't waited on by the relay, so a test lets it settle.
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function message(overrides: Record<string, unknown> = {}) {
	nextId += 1n;
	const react = vi.fn<(emoji: string) => Promise<unknown>>(async () => ({}));
	const sent = {
		id: String(nextId),
		type: MessageType.Default,
		webhookId: null,
		author: { id: 'u1', bot: false, displayName: 'alex_global' },
		member: { displayName: 'Alex' },
		guildId: 'g1',
		channelId: 'chat',
		guild: { members: { cache: new Collection() } },
		cleanContent: 'anyone on?',
		attachments: new Collection(),
		stickers: new Collection(),
		mentions: { repliedUser: null },
		inGuild: () => true,
		react,
		...overrides,
	} as unknown as Message;
	return { sent, react };
}

describe('marking chat sent while the server is down (decision 0015)', () => {
	it('reacts ⛔ to a message while the server is reported down, and still passes it on', async () => {
		const bridge = bridgeIn();
		reported(bridge, false);
		const deliver = vi.spyOn(hub, 'deliver');
		const { sent, react } = message();

		relayMessage(sent, hub);
		await settled();

		expect(react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
		expect(deliver).toHaveBeenCalledOnce();
	});

	it.each([
		['up', true],
		["the helper can't tell yet", null],
	] as const)('marks nothing while the server is reported %s', async (_, up) => {
		reported(bridgeIn(), up);
		const { sent, react } = message();

		relayMessage(sent, hub);
		await settled();

		expect(react).not.toHaveBeenCalled();
	});

	it('marks nothing while the state is unknown: no report since connecting, or a lapsed session', async () => {
		const quiet = bridgeIn();
		hub.connect(quiet.id);
		const first = message();
		relayMessage(first.sent, hub);

		reported(quiet, false);
		time += LEASE_MS + 1;
		const second = message();
		relayMessage(second.sent, hub);
		await settled();

		expect(first.react).not.toHaveBeenCalled();
		expect(second.react).not.toHaveBeenCalled();
	});

	it('marks a message for bridges sharing the channel only when all of them are down, and once', async () => {
		const survival = bridgeIn();
		const creative = bridgeIn();
		reported(survival, false);
		reported(creative, true);
		const reachesCreative = message();
		relayMessage(reachesCreative.sent, hub);

		reported(creative, false);
		const reachesNeither = message();
		relayMessage(reachesNeither.sent, hub);
		await settled();

		expect(reachesCreative.react).not.toHaveBeenCalled();
		expect(reachesNeither.react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
	});

	it("marks nothing the relay doesn't take: an app's message, another channel, one with nothing to show", async () => {
		reported(bridgeIn(), false);
		const messages = [
			message({ author: { id: 'b1', bot: true, displayName: 'Some app' } }),
			message({ channelId: 'general' }),
			message({ cleanContent: '' }),
		];

		for (const { sent } of messages) relayMessage(sent, hub);
		await settled();

		for (const { react } of messages) expect(react).not.toHaveBeenCalled();
	});

	it('stops marking a bridge after Missing Permissions, logged once, until its chat channel changes (or the retry)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const bridge = bridgeIn();
		reported(bridge, false);
		const refused = message();
		refused.react.mockRejectedValue(discordError(RESTJSONErrorCodes.MissingPermissions, 403));
		relayMessage(refused.sent, hub);
		await settled();

		const later = message();
		relayMessage(later.sent, hub);
		await settled();

		expect(refused.react).toHaveBeenCalledOnce();
		expect(later.react).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledOnce();
		expect(warn.mock.calls[0]?.[0]).toContain('Add Reactions and Read Message History');
		expect(warn.mock.calls[0]?.[0]).not.toContain('discord.com');

		replaceBridgeConnection(bridge.id, { chat: { channelId: 'chat-2', webhookId: 'wh-2', token: 'tok-2' } });
		markBridgeAnnounced(bridge.id, 'chat-2');
		const moved = message({ channelId: 'chat-2' });
		relayMessage(moved.sent, hub);
		await settled();

		expect(moved.react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
	});

	it('tries a refused bridge again after REFUSED_RETRY_MS, not before (decision 0016)', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		reported(bridgeIn(), false);
		const refused = message();
		refused.react.mockRejectedValue(discordError(RESTJSONErrorCodes.MissingPermissions, 403));
		relayMessage(refused.sent, hub);
		await settled();

		vi.advanceTimersByTime(REFUSED_RETRY_MS - 1);
		const tooSoon = message();
		relayMessage(tooSoon.sent, hub);
		await settled();
		vi.advanceTimersByTime(1);
		const granted = message();
		relayMessage(granted.sent, hub);
		await settled();

		expect(tooSoon.react).not.toHaveBeenCalled();
		expect(granted.react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
		expect(warn).toHaveBeenCalledOnce();
		expect(warn.mock.calls[0]?.[0]).toContain('Not marking chat there for 10 minutes');
	});

	it('retries with one message, the rest waiting for its answer, and waits another REFUSED_RETRY_MS when refused again', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		reported(bridgeIn(), false);
		const missing = () => discordError(RESTJSONErrorCodes.MissingPermissions, 403);
		const first = message();
		first.react.mockRejectedValue(missing());
		relayMessage(first.sent, hub);
		await settled();

		vi.advanceTimersByTime(REFUSED_RETRY_MS);
		const burst = [message(), message(), message()];
		for (const { react } of burst) react.mockRejectedValue(missing());
		for (const { sent } of burst) relayMessage(sent, hub);
		await settled();

		expect(burst.map(({ react }) => react.mock.calls.length)).toEqual([1, 0, 0]);
		expect(warn).toHaveBeenCalledTimes(2);

		vi.advanceTimersByTime(REFUSED_RETRY_MS - 1);
		const tooSoon = message();
		relayMessage(tooSoon.sent, hub);
		await settled();
		expect(tooSoon.react).not.toHaveBeenCalled();
	});

	it('marks every message again once a retry is taken', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		reported(bridgeIn(), false);
		const first = message();
		first.react.mockRejectedValue(discordError(RESTJSONErrorCodes.MissingPermissions, 403));
		relayMessage(first.sent, hub);
		await settled();

		vi.advanceTimersByTime(REFUSED_RETRY_MS);
		const retry = message();
		relayMessage(retry.sent, hub);
		await settled();
		const after = [message(), message()];
		for (const { sent } of after) relayMessage(sent, hub);
		await settled();

		expect(retry.react).toHaveBeenCalledOnce();
		for (const { react } of after) expect(react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
	});

	it('stops marking after Missing Access too, but goes on marking other bridges', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const hidden = bridgeIn();
		const other = bridgeIn('chat-other');
		reported(hidden, false);
		reported(other, false);
		const refused = message();
		refused.react.mockRejectedValue(discordError(RESTJSONErrorCodes.MissingAccess, 403));
		relayMessage(refused.sent, hub);
		await settled();

		const elsewhere = message({ channelId: 'chat-other' });
		relayMessage(elsewhere.sent, hub);
		await settled();

		expect(elsewhere.react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
	});

	it.each([
		['the message was deleted first', RESTJSONErrorCodes.UnknownMessage, 404],
		['its author blocked the bot', RESTJSONErrorCodes.ReactionWasBlocked, 403],
	])('says nothing and goes on marking when %s', async (_, code, status) => {
		const warn = vi.spyOn(console, 'warn');
		const error = vi.spyOn(console, 'error');
		reported(bridgeIn(), false);
		const first = message();
		first.react.mockRejectedValue(discordError(code, status));
		relayMessage(first.sent, hub);
		await settled();

		const next = message();
		relayMessage(next.sent, hub);
		await settled();

		expect(next.react).toHaveBeenCalledOnce();
		expect(warn).not.toHaveBeenCalled();
		expect(error).not.toHaveBeenCalled();
	});

	it("logs any other failure without the request's URL, and goes on marking", async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		reported(bridgeIn(), false);
		const first = message();
		first.react.mockRejectedValue(discordError(RESTJSONErrorCodes.MaximumNumberOfReactionsReached, 400));
		relayMessage(first.sent, hub);
		await settled();

		const next = message();
		relayMessage(next.sent, hub);
		await settled();

		expect(error).toHaveBeenCalledOnce();
		expect(error.mock.calls[0]?.[0]).toContain('30010');
		expect(error.mock.calls[0]?.[0]).not.toContain('discord.com');
		expect(next.react).toHaveBeenCalledOnce();
	});
});

describe('explaining the ⛔ once per outage (decision 0016)', () => {
	async function marked(channelId = 'chat') {
		const sent = message({ channelId });
		relayMessage(sent.sent, hub);
		await settled();
		return sent;
	}

	it("posts once at the outage's first ⛔, through the bridge's chat webhook under its name", async () => {
		const bridge = bridgeIn();
		reported(bridge, false);

		await marked();
		await marked();

		expect(posted).toHaveBeenCalledExactlyOnceWith({
			webhook: { id: bridge.chat_webhook_id, token: bridge.chat_webhook_token },
			username: 'Survival',
			content: downMarkText('Survival', '⛔'),
		});
	});

	it('says the server is down, that chat waits for it, and what the ⛔ means, its name escaped', () => {
		expect(downMarkText('Survival', '⛔')).toBe(
			"⛔ **Survival** is down, so messages posted here won't reach it until it's back. Until then, they get a ⛔.",
		);
		expect(downMarkText('*Sky_block*', '⛔')).toContain('**\\*Sky\\_block\\***');
	});

	it('posts nothing while nothing is marked: up, unknown, or a ⛔ Discord refused', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const up = bridgeIn('chat-up');
		reported(up, true);
		await marked('chat-up');
		bridgeIn('chat-unknown');
		await marked('chat-unknown');
		reported(bridgeIn(), false);
		const refused = message();
		refused.react.mockRejectedValue(discordError(RESTJSONErrorCodes.MissingPermissions, 403));
		relayMessage(refused.sent, hub);
		await settled();

		expect(posted).not.toHaveBeenCalled();
	});

	it('posts again for a new outage, but not when the helper reconnects during one', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const bridge = bridgeIn();
		reported(bridge, false);
		await marked();

		time += 1000;
		reported(bridge, null);
		reported(bridge, false);
		await marked();
		expect(posted).toHaveBeenCalledOnce();

		vi.advanceTimersByTime(ANNOUNCEMENT_RETRY_MS);
		time += 1000;
		reported(bridge, true);
		reported(bridge, false);
		await marked();
		expect(posted).toHaveBeenCalledTimes(2);
	});

	it('posts no more than once per ANNOUNCEMENT_RETRY_MS, however often a crash loop starts an outage', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const bridge = bridgeIn();
		reported(bridge, false);
		await marked();
		for (let crash = 0; crash < 5; crash++) {
			vi.advanceTimersByTime(60_000);
			time += 60_000;
			reported(bridge, true);
			reported(bridge, false);
			await marked();
		}
		expect(posted).toHaveBeenCalledOnce();

		vi.advanceTimersByTime(ANNOUNCEMENT_RETRY_MS);
		await marked();
		expect(posted).toHaveBeenCalledTimes(2);
	});

	it('posts once for two marks at once, the first post still on its way', async () => {
		posted.mockReturnValue(new Promise(() => {}));
		reported(bridgeIn(), false);
		const both = [message(), message()];

		for (const { sent } of both) relayMessage(sent, hub);
		await settled();

		for (const { react } of both) expect(react).toHaveBeenCalledOnce();
		expect(posted).toHaveBeenCalledOnce();
	});

	it('posts once for each bridge sharing the channel, under its own name', async () => {
		const survival = bridgeIn();
		const creative = testBridge({ serverName: 'Creative', chat: { channelId: 'chat', webhookId: 'wh-2' } });
		markBridgeAnnounced(creative.id, 'chat');
		reported(survival, false);
		reported(creative, false);

		await marked();

		expect(posted.mock.calls.map(([post]) => post.username).sort()).toEqual(['Creative', 'Survival']);
	});

	it('tries a failed post again only at a mark ANNOUNCEMENT_RETRY_MS later, logged without the token', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const bridge = bridgeIn();
		reported(bridge, false);
		posted.mockRejectedValueOnce(
			Object.assign(new Error('Forbidden'), {
				status: 403,
				code: 50013,
				url: `https://discord.com/api/webhooks/1/${bridge.chat_webhook_token}`,
			}),
		);
		await marked();

		vi.advanceTimersByTime(ANNOUNCEMENT_RETRY_MS - 1);
		await marked();
		expect(posted).toHaveBeenCalledOnce();
		vi.advanceTimersByTime(1);
		await marked();

		expect(posted).toHaveBeenCalledTimes(2);
		expect(error).toHaveBeenCalledOnce();
		expect(error.mock.calls[0]?.[0]).toContain('saying the server is down failed (403 50013 Forbidden)');
		expect(error.mock.calls[0]?.[0]).not.toContain(bridge.chat_webhook_token);
	});

	it('stops posting through a webhook Discord says is gone (until regenerating replaces it)', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const bridge = bridgeIn();
		reported(bridge, false);
		posted.mockRejectedValueOnce(
			Object.assign(new Error('Unknown Webhook'), { status: 404, code: RESTJSONErrorCodes.UnknownWebhook }),
		);
		await marked();
		time += 1000;
		reported(bridge, true);
		reported(bridge, false);
		await marked();

		expect(posted).toHaveBeenCalledOnce();
		expect(error).toHaveBeenCalledOnce();

		replaceBridgeConnection(bridge.id, { chat: { channelId: 'chat', webhookId: 'wh-new', token: 'tok-new' } });
		time += 1000;
		reported(bridge, true);
		reported(bridge, false);
		await marked();
		expect(posted).toHaveBeenCalledTimes(2);
	});
});

describe("each bridge's own down mark (decision 0017)", () => {
	const DEFAULTS: DownMarkSettings = { reactions: true, notice: true, noticeGapMinutes: 10, emoji: '⛔' };
	function configured(down: Partial<DownMarkSettings>, chatChannelId = 'chat') {
		const bridge = bridgeIn(chatChannelId);
		updateBridgeSettings(bridge.id, { down: { ...DEFAULTS, ...down } });
		reported(bridge, false);
		return bridge;
	}
	async function marked(channelId = 'chat') {
		const sent = message({ channelId });
		relayMessage(sent.sent, hub);
		await settled();
		return sent;
	}

	it('reacts with the emoji chosen, and names it in the post', async () => {
		configured({ emoji: '🚫' });

		const { react } = await marked();

		expect(react).toHaveBeenCalledExactlyOnceWith('🚫');
		expect(posted.mock.calls[0]?.[0].content).toBe(downMarkText('Survival', '🚫'));
		expect(downMarkText('Survival', '🚫')).toContain('Until then, they get a 🚫.');
	});

	it('with reactions off, reacts to nothing and posts at the first message, without the reaction sentence', async () => {
		configured({ reactions: false });

		const first = await marked();
		const second = await marked();

		expect(first.react).not.toHaveBeenCalled();
		expect(second.react).not.toHaveBeenCalled();
		expect(posted).toHaveBeenCalledOnce();
		expect(posted.mock.calls[0]?.[0].content).toBe(
			"**Survival** is down, so messages posted here won't reach it until it's back.",
		);
	});

	it('with the post off, reacts but posts nothing', async () => {
		configured({ notice: false });

		const { react } = await marked();

		expect(react).toHaveBeenCalledExactlyOnceWith('⛔');
		expect(posted).not.toHaveBeenCalled();
	});

	it('with both off, does nothing at all', async () => {
		configured({ reactions: false, notice: false });

		const { react } = await marked();

		expect(react).not.toHaveBeenCalled();
		expect(posted).not.toHaveBeenCalled();
	});

	it('waits the gap chosen between two posts', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const bridge = configured({ noticeGapMinutes: 3 });
		await marked();
		const nextOutage = () => {
			time += 1000;
			reported(bridge, true);
			reported(bridge, false);
		};

		vi.advanceTimersByTime(3 * 60_000 - 1);
		nextOutage();
		await marked();
		expect(posted).toHaveBeenCalledOnce();
		vi.advanceTimersByTime(1);
		nextOutage();
		await marked();
		expect(posted).toHaveBeenCalledTimes(2);
	});

	it('reacts once with each emoji the bridges sharing the channel chose, skipping those that react not', async () => {
		configured({ emoji: '🚫' });
		configured({ emoji: '⛔' });
		configured({ emoji: '⛔' });
		configured({ reactions: false, emoji: '🛑' });

		const { react } = await marked();

		// In the bridges' order, which for ones paired at once is their random ids'.
		expect(react.mock.calls.map(([emoji]) => emoji).sort()).toEqual(['⛔', '🚫']);
	});

	it("reacts ⛔ instead of an emoji Discord says it doesn't know, logged once, and still explains with ⛔", async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		configured({ emoji: '🫨' });
		const first = message();
		first.react.mockImplementation(async (emoji) => {
			if (emoji === '🫨') throw discordError(RESTJSONErrorCodes.UnknownEmoji, 400);
			return {};
		});
		relayMessage(first.sent, hub);
		await settled();
		const second = await marked();

		expect(first.react.mock.calls).toEqual([['🫨'], ['⛔']]);
		expect(second.react).toHaveBeenCalledExactlyOnceWith('⛔');
		expect(warn).toHaveBeenCalledOnce();
		expect(posted.mock.calls[0]?.[0].content).toBe(downMarkText('Survival', '⛔'));
	});

	it('takes a gap shortened since the last post at once', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const bridge = configured({ noticeGapMinutes: 1440 });
		await marked();
		updateBridgeSettings(bridge.id, { down: { ...DEFAULTS, noticeGapMinutes: 5 } });

		vi.advanceTimersByTime(5 * 60_000);
		time += 1000;
		reported(bridge, true);
		reported(bridge, false);
		await marked();

		expect(posted).toHaveBeenCalledTimes(2);
	});
});

describe('marking chat while the helper is away (decision 0018)', () => {
	async function marked() {
		const sent = message();
		relayMessage(sent.sent, hub);
		await settled();
		return sent;
	}

	it("reacts and explains once while a bridge's helper hasn't connected since the bot started 2 minutes ago, and still passes chat on", async () => {
		const bridge = bridgeIn();
		const deliver = vi.spyOn(hub, 'deliver');
		time += AWAY_AFTER_START_MS;

		const first = await marked();
		const second = await marked();

		expect(first.react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
		expect(second.react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
		expect(deliver).toHaveBeenCalledTimes(2);
		expect(posted).toHaveBeenCalledExactlyOnceWith({
			webhook: { id: bridge.chat_webhook_id, token: bridge.chat_webhook_token },
			username: 'Survival',
			content: downMarkText('Survival', '⛔', 'away'),
		});
	});

	it("marks nothing in the bot's first 2 minutes, while helpers reconnect after a deploy", async () => {
		bridgeIn();
		time += AWAY_AFTER_START_MS - 1;

		const sent = await marked();

		expect(sent.react).not.toHaveBeenCalled();
		expect(posted).not.toHaveBeenCalled();
	});

	it("marks nothing while the helper's session is live, its state still unknown", async () => {
		const bridge = bridgeIn();
		time += AWAY_AFTER_START_MS;
		hub.connect(bridge.id);

		const sent = await marked();

		expect(sent.react).not.toHaveBeenCalled();
	});

	it('marks once the session lapses, even with the server last reported up', async () => {
		const bridge = bridgeIn();
		time += AWAY_AFTER_START_MS;
		reported(bridge, true);
		time += LEASE_MS + 1;

		const sent = await marked();

		expect(sent.react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
		expect(posted.mock.calls[0]?.[0].content).toBe(downMarkText('Survival', '⛔', 'away'));
	});

	it('marks a message in a shared channel only when no bridge takes it in: one away and one down, not one away and one up', async () => {
		const away = testBridge({ chat: { channelId: 'chat', webhookId: 'wh-away' } });
		const other = testBridge({ chat: { channelId: 'chat', webhookId: 'wh-other' } });
		markBridgeAnnounced(away.id, 'chat');
		markBridgeAnnounced(other.id, 'chat');
		time += AWAY_AFTER_START_MS;
		reported(other, true);
		const reachesOne = await marked();
		expect(reachesOne.react).not.toHaveBeenCalled();

		reported(other, false);
		const reachesNone = await marked();

		expect(reachesNone.react).toHaveBeenCalledOnce();
		// Each bridge's own reason; the two posts aren't ordered.
		expect(new Map(posted.mock.calls.map(([post]) => [post.webhook.id, post.content]))).toEqual(
			new Map([
				[away.chat_webhook_id, downMarkText('Survival', '⛔', 'away')],
				[other.chat_webhook_id, downMarkText('Survival', '⛔')],
			]),
		);
	});

	it("explains a helper away after a down server as a new outage, once the bridge's gap allows", async () => {
		// The gap runs on Date.now, the hub on `time`.
		vi.useFakeTimers({ toFake: ['Date'] });
		const bridge = bridgeIn();
		time += AWAY_AFTER_START_MS;
		reported(bridge, false);
		await marked();
		time += LEASE_MS + 1;
		await marked();
		expect(posted).toHaveBeenCalledOnce();

		vi.advanceTimersByTime(bridge.down_notice_gap_minutes * 60_000);
		await marked();
		await marked();

		expect(posted.mock.calls.map(([post]) => post.content)).toEqual([
			downMarkText('Survival', '⛔'),
			downMarkText('Survival', '⛔', 'away'),
		]);
	});

	it('explains an absence after regenerating, though one since the bot started was explained already', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const bridge = bridgeIn();
		time += AWAY_AFTER_START_MS;
		await marked();
		reported(bridge, true);
		time += 24 * 60 * 60_000;
		vi.advanceTimersByTime(24 * 60 * 60_000);
		hub.end(bridge.id);

		await marked();

		expect(posted.mock.calls.map(([post]) => post.content)).toEqual([
			downMarkText('Survival', '⛔', 'away'),
			downMarkText('Survival', '⛔', 'away'),
		]);
	});

	it('explains a down server once though its helper was away a while in it', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const bridge = bridgeIn();
		time += AWAY_AFTER_START_MS;
		reported(bridge, false);
		await marked();
		time += LEASE_MS + 1;
		vi.advanceTimersByTime(bridge.down_notice_gap_minutes * 60_000);
		await marked();
		reported(bridge, false);
		vi.advanceTimersByTime(bridge.down_notice_gap_minutes * 60_000);

		await marked();

		expect(posted.mock.calls.map(([post]) => post.content)).toEqual([
			downMarkText('Survival', '⛔'),
			downMarkText('Survival', '⛔', 'away'),
		]);
	});

	it("says the server isn't connected to Discord and that chat waits for it, without guessing why", () => {
		expect(downMarkText('Survival', '⛔', 'away')).toBe(
			"⛔ **Survival** isn't connected to Discord, so messages posted here won't reach it until it's back. Until then, they get a ⛔.",
		);
		expect(downMarkText('Survival', null, 'away')).toBe(
			"**Survival** isn't connected to Discord, so messages posted here won't reach it until it's back.",
		);
	});
});

describe('marking chat while RCON fails with the server up (decision 0018)', () => {
	function reportedChat(bridge: MinecraftBridge, chat: boolean | undefined, up: boolean = true) {
		const state = chat === undefined ? { up, players: [] } : { up, players: [], chat };
		expect(hub.reportState(bridge.id, hub.connect(bridge.id), state, time)).toBe('kept');
	}

	async function marked(channelId = 'chat') {
		const sent = message({ channelId });
		relayMessage(sent.sent, hub);
		await settled();
		return sent;
	}

	it('reacts and explains once, with its own line, while the helper reports chat not reaching the game', async () => {
		const bridge = bridgeIn();
		reportedChat(bridge, false);

		const first = await marked();
		await marked();

		expect(first.react).toHaveBeenCalledExactlyOnceWith(DOWN_MARK);
		expect(posted).toHaveBeenCalledExactlyOnceWith({
			webhook: { id: bridge.chat_webhook_id, token: bridge.chat_webhook_token },
			username: 'Survival',
			content: downMarkText('Survival', '⛔', 'rcon'),
		});
	});

	it.each([
		['chat reaches the game', true],
		['an older helper says nothing of it', undefined],
	] as const)('marks nothing while %s', async (_, chat) => {
		reportedChat(bridgeIn(), chat);

		const sent = await marked();

		expect(sent.react).not.toHaveBeenCalled();
	});

	it('marks nothing in a shared channel while another bridge takes the message in', async () => {
		reportedChat(bridgeIn(), false);
		reportedChat(bridgeIn(), true);

		const sent = await marked();

		expect(sent.react).not.toHaveBeenCalled();
	});

	it('explains a server going down after RCON failed as a new outage, once the gap allows', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const bridge = bridgeIn();
		reportedChat(bridge, false);
		await marked();
		reportedChat(bridge, undefined, false);
		vi.advanceTimersByTime(bridge.down_notice_gap_minutes * 60_000);
		await marked();

		expect(posted.mock.calls.map(([post]) => post.content)).toEqual([
			downMarkText('Survival', '⛔', 'rcon'),
			downMarkText('Survival', '⛔'),
		]);
	});

	it("says the server is up but chat won't reach it until a problem is fixed, without the problem's details", () => {
		expect(downMarkText('Survival', '⛔', 'rcon')).toBe(
			"⛔ **Survival** is up, but messages posted here won't reach it until a problem on its side is fixed. Until then, they get a ⛔.",
		);
	});
});
