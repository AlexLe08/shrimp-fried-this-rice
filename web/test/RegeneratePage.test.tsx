import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RegeneratePage } from '../src/RegeneratePage.tsx';

const GUILD = '123456789012345678';
const BRIDGE = 'AbCdEfGhIjKlMnOpQr_-12';
const URL = `/api/servers/${GUILD}/minecraft/bridges/${BRIDGE}/regenerate`;
const CONFIG = {
	serverName: 'Survival',
	logPath: '',
	webhooks: { chat: 'https://discord.com/api/webhooks/3/a', alerts: 'https://discord.com/api/webhooks/4/b' },
	bot: { url: 'https://dash.example/minecraft/', bridge: BRIDGE, secret: 'the-new-secret' },
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const form = (token = 'token-1') => json(200, { serverName: 'Survival', token });
const regenerated = (undeleted: unknown[] = []) => json(200, { serverName: 'Survival', config: CONFIG, undeleted });

/** A fetch giving each answer in turn, the last one from then on. */
function answering(...answers: (Response | Error)[]) {
	let call = 0;
	return vi.fn(() => {
		const answer = answers[Math.min(call++, answers.length - 1)]!;
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
	}) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const sentTokens = (fetchFn: ReturnType<typeof vi.fn>) =>
	fetchFn.mock.calls
		.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
		.map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { token: string }).token);

async function renderPage(fetchFn: typeof fetch) {
	render(<RegeneratePage guildId={GUILD} bridgeId={BRIDGE} fetchFn={fetchFn} />);
	await screen.findByRole('button', { name: 'Regenerate' });
}

const send = () => fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

describe('the regenerate page', () => {
	afterEach(() => {
		cleanup();
	});

	it('asks first, saying the helper stops until the new config is in place, with the way back', async () => {
		const fetchFn = answering(form());
		await renderPage(fetchFn);

		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Regenerate Survival's config");
		expect(document.body.textContent).toContain('stops posting in Discord and reaching the bot');
		expect(screen.getByRole('button', { name: 'Regenerate' }).className).toBe('button-danger');
		expect(screen.getByRole('link', { name: 'Back to its Minecraft servers' }).getAttribute('href')).toBe(
			`/app/servers/${GUILD}/minecraft`,
		);
		expect(sentTokens(fetchFn)).toEqual([]);
	});

	it('sends the token, then shows the new config once, focused on what happened', async () => {
		const fetchFn = answering(form(), regenerated());
		await renderPage(fetchFn);

		send();
		const said = await screen.findByText('The config is regenerated: the old one no longer works.');

		expect(sentTokens(fetchFn)).toEqual(['token-1']);
		// The page focuses it in an effect after it mounts, which a find can beat.
		await waitFor(() => expect(document.activeElement).toBe(said));
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Survival's config regenerated");
		const box = screen.getByLabelText('mcbridge.json') as HTMLTextAreaElement;
		expect(JSON.parse(box.value)).toEqual(CONFIG);
		expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull();
		expect(document.body.textContent).not.toContain("Discord wouldn't delete");
	});

	it('names an old webhook Discord kept, as it still posts', async () => {
		await renderPage(answering(form(), regenerated([{ channel: { id: 'c2', name: 'mc-alerts' }, webhookId: '902' }])));

		send();
		await screen.findByLabelText('mcbridge.json');

		expect(document.body.textContent).toContain(
			"Discord wouldn't delete an old webhook, so anyone with the old config can still post through it.",
		);
		expect(screen.getByRole('listitem').textContent).toBe('ID 902 in #mc-alerts');
	});

	it('says what to fix, naming the channel, and sends the new token next', async () => {
		const fetchFn = answering(
			form(),
			json(400, { error: 'member-cant-manage-channel', channel: { id: 'c2', name: 'mc-alerts' }, token: 'token-2' }),
			regenerated(),
		);
		await renderPage(fetchFn);

		send();
		await screen.findByText('You need View Channel and Manage Webhooks in #mc-alerts.');
		send();
		await screen.findByLabelText('mcbridge.json');

		expect(sentTokens(fetchFn)).toEqual(['token-1', 'token-2']);
	});

	it.each([
		[json(409, { error: 'sent' }), 'That form was already sent, or has expired.'],
		[new Error('offline'), "The bot didn't answer, so it may have regenerated the config."],
		[json(500, {}), 'Something went wrong, and it may have regenerated the config.'],
	])('offers loading the page again, not sending again, after %s', async (answer, text) => {
		const fetchFn = answering(form(), answer, form('token-3'));
		await renderPage(fetchFn);

		send();
		await screen.findByText(text, { exact: false });

		expect((screen.getByRole('button', { name: 'Regenerate' }) as HTMLButtonElement).disabled).toBe(true);
		fireEvent.click(screen.getByRole('button', { name: 'Load the page again' }));
		await screen.findByRole('button', { name: 'Regenerate' });
		expect((screen.getByRole('button', { name: 'Regenerate' }) as HTMLButtonElement).disabled).toBe(false);
		expect(screen.queryByRole('button', { name: 'Load the page again' })).toBeNull();
	});

	it('keeps the token after too many requests', async () => {
		const fetchFn = answering(form(), json(429, { error: 'too-many-requests' }), regenerated());
		await renderPage(fetchFn);

		send();
		await screen.findByText('Too many requests. Wait a minute, then send it again.');
		send();
		await screen.findByLabelText('mcbridge.json');

		expect(sentTokens(fetchFn)).toEqual(['token-1', 'token-1']);
	});

	it.each([
		[json(503, { error: 'pairing-off' }), "can't be paired, regenerated or removed", 'Go to its Minecraft servers'],
		[json(404, { error: 'not-found' }), 'Not found.', 'Go to its Minecraft servers'],
		[json(401, { error: 'signed-out' }), "You're signed out.", 'Go to the dashboard'],
	])('stops when loading answers %s', async (answer, text, way) => {
		render(<RegeneratePage guildId={GUILD} bridgeId={BRIDGE} fetchFn={answering(answer)} />);

		await screen.findByText(text, { exact: false });
		expect(screen.getByRole('link', { name: way })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull();
	});

	it('offers Try again when the page could not be loaded', async () => {
		const fetchFn = answering(new Error('offline'), form());
		render(<RegeneratePage guildId={GUILD} bridgeId={BRIDGE} fetchFn={fetchFn} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		await screen.findByRole('button', { name: 'Regenerate' });
	});
});
