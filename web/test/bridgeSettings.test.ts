import { describe, expect, it, vi } from 'vitest';
import {
	formOf,
	loadBridgeSettings,
	missingText,
	refusedText,
	saveBridgeSettings,
	type BridgeSettings,
} from '../src/bridgeSettings.ts';

const GUILD = '123456789012345678';
const BRIDGE = 'AbCdEfGhIjKlMnOpQr_-12';
const URL = `/api/servers/${GUILD}/minecraft/bridges/${BRIDGE}`;
const SETTINGS: BridgeSettings = {
	id: BRIDGE,
	settings: {
		serverName: 'Survival',
		prefix: '[Discord]',
		colour: 'gold',
		defaultPicture: '',
		hiddenPosts: ['deaths'],
		down: { reactions: true, notice: false, noticeGapMinutes: 10, emoji: '⛔' },
	},
	gapMinutes: { min: 1, max: 1440 },
	missingToMark: ['AddReactions'],
	markEmojiUnknown: false,
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const answering = (response: Response) =>
	vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("a bridge's settings' client", () => {
	it('loads them uncached, and takes an answer only in their shape', async () => {
		const fetchFn = answering(json(200, SETTINGS));

		expect(await loadBridgeSettings(GUILD, BRIDGE, fetchFn)).toEqual({ ok: true, value: SETTINGS });
		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
		for (const settings of [
			{ ...SETTINGS.settings, hiddenPosts: ['fishing'] },
			{ ...SETTINGS.settings, down: { ...SETTINGS.settings.down, noticeGapMinutes: '10' } },
		]) {
			const answer = await loadBridgeSettings(GUILD, BRIDGE, answering(json(200, { ...SETTINGS, settings })));
			expect(answer).toEqual({ ok: false, problem: 'failed' });
		}
		const missing = { ...SETTINGS, missingToMark: ['ManageWebhooks'] };
		expect(await loadBridgeSettings(GUILD, BRIDGE, answering(json(200, missing)))).toEqual({
			ok: false,
			problem: 'failed',
		});
	});

	it('sends the whole form as JSON, the gap as typed, and gives the settings answered', async () => {
		const fetchFn = answering(json(200, SETTINGS));
		const form = formOf(SETTINGS.settings);

		expect(await saveBridgeSettings(GUILD, BRIDGE, form, fetchFn)).toEqual({ ok: true, bridge: SETTINGS });
		const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
		expect(url).toBe(`${URL}/settings`);
		expect(init.method).toBe('POST');
		expect(JSON.parse(init.body as string)).toEqual({
			serverName: 'Survival',
			prefix: '[Discord]',
			colour: 'gold',
			defaultPicture: '',
			hiddenPosts: ['deaths'],
			down: { reactions: true, notice: false, noticeGapMinutes: '10', emoji: '⛔' },
		});
	});

	it('reads the fields refused, keeping only those it knows', async () => {
		const refused = json(400, { error: 'refused', refused: ['prefix', 'downEmoji', 'somethingNew'] });

		expect(await saveBridgeSettings(GUILD, BRIDGE, formOf(SETTINGS.settings), answering(refused))).toEqual({
			ok: false,
			refused: ['prefix', 'downEmoji'],
		});
		const none = json(400, { error: 'refused', refused: ['somethingNew'] });
		expect(await saveBridgeSettings(GUILD, BRIDGE, formOf(SETTINGS.settings), answering(none))).toEqual({
			ok: false,
			problem: 'failed',
		});
	});

	it('gives the problem of any other refusal', async () => {
		expect(
			await saveBridgeSettings(GUILD, BRIDGE, formOf(SETTINGS.settings), answering(json(404, { error: 'not-found' }))),
		).toEqual({ ok: false, problem: 'not-found' });
	});

	it('words the gap refused with the bounds the bot gave', () => {
		expect(refusedText('downNoticeGapMinutes', { min: 2, max: 30 })).toContain('from 2 to 30');
	});

	it('names what the bot lacks to react, with the emoji chosen', () => {
		expect(missingText(['AddReactions'], '🚫')).toMatch(
			/^The bot needs Add Reactions in its chat channel to react 🚫 .* Allow it .* the 🚫 comes back within 10 minutes\.$/,
		);
		expect(missingText(['ReadMessageHistory', 'AddReactions'], '⛔')).toMatch(
			/^The bot needs Read Message History and Add Reactions .* Allow them /,
		);
	});
});
