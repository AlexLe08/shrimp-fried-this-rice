import { describe, expect, it, vi } from 'vitest';
import { loadPairingForm, pair, problemText, refusalText, type PairingRefusal } from '../src/pairing.ts';

const GUILD = '123456789012345678';
const URL = `/api/servers/${GUILD}/minecraft/new`;
const TOKEN = 'AbCdEfGhIjKlMnOpQrSt_-';
const CHOICES = [
	{ id: 'c1', name: 'mc-chat' },
	{ id: 'c2', name: 'mc-alerts' },
];
const FIELDS = { token: TOKEN, serverName: 'Survival', chat: 'c1', alerts: 'c2' };
const CONFIG = {
	serverName: 'Survival',
	logPath: '',
	webhooks: { chat: 'https://discord.com/api/webhooks/1/a', alerts: 'https://discord.com/api/webhooks/2/b' },
	bot: { url: 'https://dash.example/minecraft/', bridge: 'b1', secret: 'the-secret' },
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const answering = (response: Response) => vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch;

describe('loadPairingForm', () => {
	it('asks for the form, uncached, and gives its token and channels', async () => {
		const fetchFn = answering(json(200, { token: TOKEN, choices: CHOICES }));

		expect(await loadPairingForm(GUILD, fetchFn)).toEqual({ ok: true, form: { token: TOKEN, choices: CHOICES } });
		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
	});

	it.each([
		[503, { error: 'pairing-off' }, { problem: 'pairing-off' }],
		[409, { error: 'bridge-limit', max: 10 }, { problem: 'bridge-limit', max: 10 }],
		[404, { error: 'not-found' }, 'not-found'],
		[401, { error: 'signed-out' }, 'signed-out'],
		[429, { error: 'too-many-requests' }, 'too-many-requests'],
		[409, { error: 'bridge-limit' }, 'failed'],
		[200, { token: TOKEN, choices: [{ id: 'c1' }] }, 'failed'],
		[200, { choices: CHOICES }, 'failed'],
	])('reads a %i answer of %o', async (status, body, problem) => {
		expect(await loadPairingForm(GUILD, answering(json(status, body)))).toEqual({ ok: false, problem });
	});
});

describe('pair', () => {
	it('sends the token and fields as JSON, and gives the config', async () => {
		const fetchFn = answering(json(200, { serverName: 'Survival', config: CONFIG }));

		expect(await pair(GUILD, FIELDS, fetchFn)).toEqual({
			ok: true,
			paired: { serverName: 'Survival', config: CONFIG },
		});
		expect(fetchFn).toHaveBeenCalledWith(URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(FIELDS),
		});
	});

	it.each<[number, Record<string, unknown>, PairingRefusal]>([
		[400, { error: 'no-channel' }, { error: 'no-channel' }],
		[400, { error: 'bad-name' }, { error: 'bad-name' }],
		[502, { error: 'error' }, { error: 'error' }],
		[400, { error: 'unusable-channel', channelId: 'c9' }, { error: 'unusable-channel', channelId: 'c9' }],
		[
			400,
			{ error: 'member-cant-manage-channel', channelId: 'c2' },
			{ error: 'member-cant-manage-channel', channelId: 'c2' },
		],
		[
			400,
			{ error: 'bot-missing-permissions', channelId: 'c2', missing: ['ManageWebhooks'] },
			{ error: 'bot-missing-permissions', channelId: 'c2', missing: ['ManageWebhooks'] },
		],
		[
			400,
			{ error: 'webhook-limit', channelId: 'c1', scope: 'server' },
			{ error: 'webhook-limit', channelId: 'c1', scope: 'server' },
		],
	])('reads a %i refusal of %o, with the new form', async (status, body, refusal) => {
		const answer = await pair(GUILD, FIELDS, answering(json(status, { ...body, token: 'new', choices: CHOICES })));

		expect(answer).toEqual({ ok: false, refusal, form: { token: 'new', choices: CHOICES } });
	});

	it.each([
		[409, { error: 'sent' }, { problem: 'sent' }],
		[409, { error: 'bridge-limit', max: 10 }, { problem: 'bridge-limit', max: 10 }],
		[503, { error: 'pairing-off' }, { problem: 'pairing-off' }],
		[404, { error: 'not-found' }, 'not-found'],
		// A refusal without the form to send again can't be acted on.
		[400, { error: 'no-channel' }, 'failed'],
		[400, { error: 'unusable-channel', token: 'new', choices: CHOICES }, 'failed'],
		[
			400,
			{ error: 'bot-missing-permissions', channelId: 'c2', missing: ['Ban'], token: 'new', choices: CHOICES },
			'failed',
		],
		[400, { error: 'webhook-limit', channelId: 'c2', scope: 'world', token: 'new', choices: CHOICES }, 'failed'],
		[200, { serverName: 'Survival' }, 'failed'],
	])('reads a %i answer of %o as a problem', async (status, body, problem) => {
		expect(await pair(GUILD, FIELDS, answering(json(status, body)))).toEqual({ ok: false, problem });
	});

	it('says the bot is unreachable when no JSON comes back', async () => {
		const fetchFn = vi.fn(() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;

		expect(await pair(GUILD, FIELDS, fetchFn)).toEqual({ ok: false, problem: 'unreachable' });
	});
});

describe('refusalText', () => {
	it.each<[PairingRefusal, string]>([
		[{ error: 'no-channel' }, 'Pick a chat channel and an alerts channel.'],
		[{ error: 'bad-name' }, 'The name must be 1 to 80 characters'],
		[{ error: 'unusable-channel', channelId: 'c9' }, "the channel with ID c9 can't be used"],
		[
			{ error: 'member-cant-manage-channel', channelId: 'c1' },
			'You need View Channel and Manage Webhooks in #mc-chat.',
		],
		[
			{ error: 'bot-missing-permissions', channelId: 'c2', missing: ['ManageWebhooks', 'ReadMessageHistory'] },
			'The bot needs Manage Webhooks, Read Message History in #mc-alerts.',
		],
		[{ error: 'webhook-limit', channelId: 'c1', scope: 'channel' }, '#mc-chat already has 15 webhooks'],
		[{ error: 'webhook-limit', channelId: 'c1', scope: 'server' }, 'already has 1000 webhooks'],
		[{ error: 'error' }, 'nothing was paired'],
	])('says what to fix for %o', (refusal, words) => {
		expect(refusalText(refusal, CHOICES)).toContain(words);
	});

	// Pairing refuses some channels before checking the admin can see them:
	// one not among their choices is named by the id they sent, never otherwise.
	it("names a channel the admin can't pick only by its id", () => {
		expect(refusalText({ error: 'member-cant-manage-channel', channelId: 'c3' }, CHOICES)).toBe(
			'You need View Channel and Manage Webhooks in the channel with ID c3.',
		);
	});
});

describe('problemText', () => {
	it('words the stops and the request problems', () => {
		expect(problemText({ problem: 'bridge-limit', max: 10 })).toBe(
			'This Discord server already has 10 Minecraft servers paired, the most it may have.',
		);
		expect(problemText({ problem: 'pairing-off' })).toBe("Minecraft servers can't be paired on this bot.");
		expect(problemText({ problem: 'sent' })).toContain('That form was already sent, or has expired.');
		expect(problemText('not-found')).toContain("This page is for a server's admins");
	});
});
