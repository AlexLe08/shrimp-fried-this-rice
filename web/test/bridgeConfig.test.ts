import { describe, expect, it, vi } from 'vitest';
import {
	channelName,
	loadRegenerateForm,
	problemText,
	regenerate,
	regenerateRefusalText,
	removeBridge,
	type RegenerateRefusal,
} from '../src/bridgeConfig.ts';

const GUILD = '123456789012345678';
const BRIDGE = 'AbCdEfGhIjKlMnOpQr_-12';
const BASE = `/api/servers/${GUILD}/minecraft/bridges/${BRIDGE}`;
const CONFIG = { serverName: 'Survival', bot: { secret: 'the-new-secret' } };
const KEPT = [{ channel: { id: 'c2', name: 'mc-alerts' }, webhookId: '902' }];

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const answering = (response: Response) => vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch;

describe('loadRegenerateForm', () => {
	it("asks for the bridge's name and a token, uncached", async () => {
		const fetchFn = answering(json(200, { serverName: 'Survival', token: 't1' }));

		expect(await loadRegenerateForm(GUILD, BRIDGE, fetchFn)).toEqual({
			ok: true,
			value: { serverName: 'Survival', token: 't1' },
		});
		expect(fetchFn).toHaveBeenCalledWith(`${BASE}/regenerate`, { cache: 'no-store' });
	});

	it.each([
		[503, { error: 'pairing-off' }, { problem: 'pairing-off' }],
		[404, { error: 'not-found' }, 'not-found'],
		[502, { error: 'error' }, 'failed'],
		[200, { serverName: 'Survival' }, 'failed'],
	])('reads a %i answer of %o', async (status, body, problem) => {
		expect(await loadRegenerateForm(GUILD, BRIDGE, answering(json(status, body)))).toEqual({ ok: false, problem });
	});
});

describe('regenerate', () => {
	it('sends the token as JSON and gives the new config and the webhooks Discord kept', async () => {
		const fetchFn = answering(json(200, { serverName: 'Survival', config: CONFIG, undeleted: KEPT }));

		expect(await regenerate(GUILD, BRIDGE, 't1', fetchFn)).toEqual({
			ok: true,
			regenerated: { serverName: 'Survival', config: CONFIG, undeleted: KEPT },
		});
		expect(fetchFn).toHaveBeenCalledWith(`${BASE}/regenerate`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"token":"t1"}',
		});
	});

	it.each([
		[400, { error: 'bridge-changed', token: 't2' }, { refusal: { error: 'bridge-changed' }, token: 't2' }],
		[502, { error: 'error', token: 't2' }, { refusal: { error: 'error' }, token: 't2' }],
		[
			400,
			{ error: 'unusable-channel', channel: { id: 'c9', name: null }, token: 't2' },
			{ refusal: { error: 'unusable-channel', channel: { id: 'c9', name: null } }, token: 't2' },
		],
		[
			400,
			{ error: 'bot-missing-permissions', channel: { id: 'c1', name: 'mc' }, missing: ['ManageWebhooks'], token: 't2' },
			{
				refusal: { error: 'bot-missing-permissions', channel: { id: 'c1', name: 'mc' }, missing: ['ManageWebhooks'] },
				token: 't2',
			},
		],
		[
			400,
			{ error: 'webhook-limit', channel: { id: 'c1', name: 'mc' }, scope: 'server', token: 't2' },
			{ refusal: { error: 'webhook-limit', channel: { id: 'c1', name: 'mc' }, scope: 'server' }, token: 't2' },
		],
	])('reads a %i refusal of %o, with its new token', async (status, body, refused) => {
		expect(await regenerate(GUILD, BRIDGE, 't1', answering(json(status, body)))).toEqual({ ok: false, ...refused });
	});

	it.each([
		[409, { error: 'sent' }, { problem: 'sent' }],
		[503, { error: 'pairing-off' }, { problem: 'pairing-off' }],
		[404, { error: 'not-found' }, 'not-found'],
		// Without a token there's no trying again: read as a failure.
		[502, { error: 'error' }, 'failed'],
		[400, { error: 'unusable-channel', channel: { id: 'c9' }, token: 't2' }, 'failed'],
		[
			400,
			{ error: 'bot-missing-permissions', channel: { id: 'c1', name: 'mc' }, missing: ['Nope'], token: 't2' },
			'failed',
		],
		[200, { serverName: 'Survival', config: CONFIG, undeleted: [{ webhookId: '902' }] }, 'failed'],
	])('reads a %i answer of %o as a stop', async (status, body, problem) => {
		expect(await regenerate(GUILD, BRIDGE, 't1', answering(json(status, body)))).toEqual({ ok: false, problem });
	});
});

describe('removeBridge', () => {
	it('sends an empty JSON body and gives what Discord kept', async () => {
		const fetchFn = answering(json(200, { serverName: 'Survival', undeleted: KEPT }));

		expect(await removeBridge(GUILD, BRIDGE, fetchFn)).toEqual({
			ok: true,
			value: { serverName: 'Survival', undeleted: KEPT },
		});
		expect(fetchFn).toHaveBeenCalledWith(`${BASE}/remove`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{}',
		});
	});

	it.each([
		[502, { error: 'error' }, { problem: 'error' }],
		[503, { error: 'pairing-off' }, { problem: 'pairing-off' }],
		[404, { error: 'not-found' }, 'not-found'],
		[409, { error: 'sent' }, { problem: 'sent' }],
	])('reads a %i answer of %o', async (status, body, problem) => {
		expect(await removeBridge(GUILD, BRIDGE, answering(json(status, body)))).toEqual({ ok: false, problem });
	});
});

describe('the texts', () => {
	it('names a channel the bot can see, else by its ID', () => {
		expect(channelName({ id: 'c1', name: 'mc-chat' })).toBe('#mc-chat');
		expect(channelName({ id: 'c9', name: null })).toBe('the channel with ID c9');
	});

	it.each<[RegenerateRefusal, string]>([
		[{ error: 'bridge-changed' }, 'Its channels changed meanwhile, and nothing was regenerated. Please try again.'],
		[{ error: 'error' }, 'the old config still works'],
		[{ error: 'unusable-channel', channel: { id: 'c9', name: null } }, 'the channel with ID c9 is gone'],
		[
			{ error: 'webhook-limit', channel: { id: 'c1', name: 'mc-chat' }, scope: 'channel' },
			"#mc-chat already has 15 webhooks, Discord's most for a channel, and the new one is made before the old one is deleted.",
		],
		[{ error: 'webhook-limit', channel: { id: 'c1', name: 'mc-chat' }, scope: 'server' }, 'already has 1000 webhooks'],
		[
			{ error: 'member-cant-manage-channel', channel: { id: 'c2', name: '<i>alerts</i>' } },
			'You need View Channel and Manage Webhooks in #<i>alerts</i>.',
		],
		[
			{ error: 'bot-missing-permissions', channel: { id: 'c2', name: null }, missing: ['ManageWebhooks'] },
			'The bot needs Manage Webhooks in the channel with ID c2.',
		],
	])('says what to fix for %o', (refusal, text) => {
		expect(regenerateRefusalText(refusal)).toContain(text);
	});

	it('says a removal failed or this bot has no pairing', () => {
		expect(problemText({ problem: 'error' })).toBe('The bot failed, and nothing was removed. Please try again.');
		expect(problemText({ problem: 'pairing-off' })).toContain("can't be paired, regenerated or removed");
	});
});
