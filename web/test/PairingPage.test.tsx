import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PairingPage } from '../src/PairingPage.tsx';

const GUILD = '123456789012345678';
const URL = `/api/servers/${GUILD}/minecraft/new`;
const CHOICES = [
	{ id: 'c1', name: 'mc-chat' },
	{ id: 'c2', name: 'mc-alerts' },
];
const CONFIG = {
	serverName: 'Survival',
	logPath: '',
	webhooks: { chat: 'https://discord.com/api/webhooks/1/a', alerts: 'https://discord.com/api/webhooks/2/b' },
	bot: { url: 'https://dash.example/minecraft/', bridge: 'b1', secret: 'the-secret' },
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const form = (token = 'token-1', choices = CHOICES) => json(200, { token, choices });

/** A fetch giving each answer in turn, the last one from then on. */
function answering(...answers: (Response | Error)[]) {
	let call = 0;
	return vi.fn(() => {
		const answer = answers[Math.min(call++, answers.length - 1)]!;
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
	}) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const sentBodies = (fetchFn: ReturnType<typeof vi.fn>) =>
	fetchFn.mock.calls
		.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
		.map(([, init]) => JSON.parse((init as RequestInit).body as string) as Record<string, string>);

async function renderPage(fetchFn: typeof fetch) {
	render(<PairingPage guildId={GUILD} fetchFn={fetchFn} />);
	await screen.findByRole('button', { name: 'Pair' });
}

function fill(name = 'Survival', chat = 'c1', alerts = 'c2') {
	fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: name } });
	fireEvent.change(screen.getByLabelText(/^Chat channel/), { target: { value: chat } });
	fireEvent.change(screen.getByLabelText(/^Alerts channel/), { target: { value: alerts } });
}

const send = () => fireEvent.click(screen.getByRole('button', { name: 'Pair' }));
const back = () => screen.getByRole('link', { name: 'Back to its Minecraft servers' });

describe('the pairing page', () => {
	afterEach(() => {
		cleanup();
	});

	it("offers the admin's channels, asked for the form uncached", async () => {
		const fetchFn = answering(form());
		await renderPage(fetchFn);

		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
		const chat = screen.getByLabelText(/^Chat channel/);
		expect([...chat.querySelectorAll('option')].map((option) => option.textContent)).toEqual([
			'Pick a channel',
			'#mc-chat',
			'#mc-alerts',
		]);
		expect(screen.getByText(/The bot needs View Channel and Manage Webhooks in both/)).toBeTruthy();
		expect(back().getAttribute('href')).toBe(`/app/servers/${GUILD}/minecraft`);
	});

	it('says why there is nothing to pick when the admin can manage no channel', async () => {
		render(<PairingPage guildId={GUILD} fetchFn={answering(form('t', []))} />);

		expect(await screen.findByText(/There's no channel to pick/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Pair' })).toBeNull();
	});

	it('sends the token with what was filled in, then shows the config once, in memory only', async () => {
		const fetchFn = answering(form(), json(200, { serverName: 'Survival', config: CONFIG }));
		const before = window.location.href;
		await renderPage(fetchFn);

		fill();
		send();

		const said = await screen.findByText('Survival is paired.');
		expect(sentBodies(fetchFn)).toEqual([{ token: 'token-1', serverName: 'Survival', chat: 'c1', alerts: 'c2' }]);
		// The page focuses it in an effect after it mounts, which a find can beat.
		await waitFor(() => expect(document.activeElement).toBe(said));
		expect(screen.getByText(/shown only this once/)).toBeTruthy();
		const box = screen.getByLabelText('mcbridge.json') as HTMLTextAreaElement;
		expect(box.readOnly).toBe(true);
		expect(JSON.parse(box.value)).toEqual(CONFIG);
		expect(screen.queryByRole('button', { name: 'Pair' })).toBeNull();
		expect(window.location.href).toBe(before);
		expect(localStorage.length).toBe(0);
		expect(sessionStorage.length).toBe(0);
		expect(back()).toBeTruthy();
	});

	it("says what to fix, naming a channel from the admin's choices, and sends the new token next", async () => {
		const fetchFn = answering(
			form(),
			json(400, {
				error: 'bot-missing-permissions',
				channelId: 'c2',
				missing: ['ManageWebhooks'],
				token: 'token-2',
				choices: CHOICES,
			}),
			json(200, { serverName: 'Survival', config: CONFIG }),
		);
		await renderPage(fetchFn);
		fill();

		send();
		expect(await screen.findByText(/The bot needs Manage Webhooks in #mc-alerts\./)).toBeTruthy();
		expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('Survival');
		send();

		await screen.findByText('Survival is paired.');
		expect(sentBodies(fetchFn).map((body) => body['token'])).toEqual(['token-1', 'token-2']);
	});

	it('names a channel no longer offered by its id, and lets go of it', async () => {
		const fetchFn = answering(
			form(),
			json(400, {
				error: 'member-cant-manage-channel',
				channelId: 'c2',
				token: 'token-2',
				choices: [CHOICES[0]],
			}),
		);
		await renderPage(fetchFn);
		fill();

		send();

		expect(
			await screen.findByText('You need View Channel and Manage Webhooks in the channel with ID c2.'),
		).toBeTruthy();
		expect((screen.getByLabelText(/^Chat channel/) as HTMLSelectElement).value).toBe('c1');
		expect((screen.getByLabelText(/^Alerts channel/) as HTMLSelectElement).value).toBe('');
	});

	it.each([
		['an answer that never came', new TypeError('offline'), /may have paired it/],
		['a token already used', json(409, { error: 'sent' }), /That form was already sent/],
	])('after %s, offers loading the form again rather than sending the token again', async (_, answer, words) => {
		const fetchFn = answering(form(), answer, form('token-2'));
		await renderPage(fetchFn);
		fill();

		send();

		expect(await screen.findByText(words)).toBeTruthy();
		expect((screen.getByRole('button', { name: 'Pair' }) as HTMLButtonElement).disabled).toBe(true);
		fireEvent.click(screen.getByRole('button', { name: 'Load the form again' }));
		await screen.findByRole('button', { name: 'Pair' });
		expect((screen.getByRole('button', { name: 'Pair' }) as HTMLButtonElement).disabled).toBe(false);
		expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('Survival');
		expect(fetchFn).toHaveBeenCalledTimes(3);
	});

	// The rate limit answers before the token is used, so it still pairs.
	it('keeps the token after too many requests', async () => {
		const fetchFn = answering(form(), json(429, { error: 'too-many-requests' }));
		await renderPage(fetchFn);
		fill();

		send();

		expect(await screen.findByText(/Too many requests\. Wait a minute, then send it again\./)).toBeTruthy();
		expect((screen.getByRole('button', { name: 'Pair' }) as HTMLButtonElement).disabled).toBe(false);
		expect(screen.queryByRole('button', { name: 'Load the form again' })).toBeNull();
	});

	it.each([
		[
			json(409, { error: 'bridge-limit', max: 10 }),
			/already has 10 Minecraft servers paired/,
			'Go to its Minecraft servers',
		],
		[json(503, { error: 'pairing-off' }), /can't be paired on this bot/, 'Go to its Minecraft servers'],
		[json(404, { error: 'not-found' }), /This page is for a server's admins/, 'Go to the dashboard'],
	])('stops at %#, with the way out', async (answer, words, way) => {
		render(<PairingPage guildId={GUILD} fetchFn={answering(answer)} />);

		expect(await screen.findByText(words)).toBeTruthy();
		expect(screen.getByRole('link', { name: way })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
	});

	it('stops when pairing finds the server full', async () => {
		await renderPage(answering(form(), json(409, { error: 'bridge-limit', max: 10 })));
		fill();

		send();

		expect(await screen.findByText(/already has 10 Minecraft servers paired/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Pair' })).toBeNull();
	});

	it('offers Try again when the form could not be loaded', async () => {
		const fetchFn = answering(new TypeError('offline'), form());
		render(<PairingPage guildId={GUILD} fetchFn={fetchFn} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		expect(await screen.findByRole('button', { name: 'Pair' })).toBeTruthy();
	});
});
