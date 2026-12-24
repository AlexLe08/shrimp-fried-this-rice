import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RemoveBridgePage } from '../src/RemoveBridgePage.tsx';

const GUILD = '123456789012345678';
const BRIDGE = 'AbCdEfGhIjKlMnOpQr_-12';
const BASE = `/api/servers/${GUILD}/minecraft/bridges/${BRIDGE}`;
const SETTINGS = {
	id: BRIDGE,
	settings: {
		serverName: 'Survival',
		prefix: '[Discord]',
		colour: 'gold',
		defaultPicture: '',
		hiddenPosts: [],
		down: { reactions: true, notice: true, noticeGapMinutes: 10, emoji: '⛔' },
	},
	gapMinutes: { min: 1, max: 1440 },
	missingToMark: [],
	markEmojiUnknown: false,
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const removed = (undeleted: unknown[] = []) => json(200, { serverName: 'Survival', undeleted });

/** A fetch giving each answer in turn, the last one from then on. */
function answering(...answers: (Response | Error)[]) {
	let call = 0;
	return vi.fn(() => {
		const answer = answers[Math.min(call++, answers.length - 1)]!;
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
	}) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

async function renderPage(fetchFn: typeof fetch) {
	render(<RemoveBridgePage guildId={GUILD} bridgeId={BRIDGE} fetchFn={fetchFn} />);
	await screen.findByRole('button', { name: 'Remove' });
}

const send = () => fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

describe('the remove page', () => {
	afterEach(() => {
		cleanup();
	});

	it('asks first, naming it and saying what goes with it, from its settings', async () => {
		const fetchFn = answering(json(200, SETTINGS));
		await renderPage(fetchFn);

		expect(fetchFn).toHaveBeenCalledWith(BASE, { cache: 'no-store' });
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Remove Survival');
		expect(document.body.textContent).toContain("This can't be undone");
		expect(screen.getByRole('button', { name: 'Remove' }).className).toBe('button-danger');
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('removes it, then says so, focused, with the way back to the list', async () => {
		const fetchFn = answering(json(200, SETTINGS), removed());
		await renderPage(fetchFn);

		send();
		const said = await screen.findByText('Survival is removed.');

		expect(fetchFn).toHaveBeenLastCalledWith(`${BASE}/remove`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{}',
		});
		// The page focuses it in an effect after it mounts, which a find can beat.
		await waitFor(() => expect(document.activeElement).toBe(said));
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Survival removed');
		expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
		expect(screen.getByRole('link', { name: 'Back to its Minecraft servers' }).getAttribute('href')).toBe(
			`/app/servers/${GUILD}/minecraft`,
		);
		expect(document.body.textContent).not.toContain("Discord wouldn't delete");
	});

	it('names the webhooks Discord kept', async () => {
		await renderPage(
			answering(
				json(200, SETTINGS),
				removed([
					{ channel: { id: 'c1', name: 'mc-chat' }, webhookId: '901' },
					{ channel: { id: 'c9', name: null }, webhookId: '902' },
				]),
			),
		);

		send();
		await screen.findByText('Survival is removed.');

		expect(document.body.textContent).toContain(
			"Discord wouldn't delete these old webhooks, so anyone with the old config can still post through them.",
		);
		expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
			'ID 901 in #mc-chat',
			'ID 902 in the channel with ID c9',
		]);
	});

	it.each([
		[json(502, { error: 'error' }), 'The bot failed, and nothing was removed. Please try again.'],
		[new Error('offline'), "The bot didn't answer, so it may have removed it."],
		[json(429, { error: 'too-many-requests' }), 'Too many requests.'],
	])('says what went wrong after %s, and lets the admin send again', async (answer, text) => {
		const fetchFn = answering(json(200, SETTINGS), answer, removed());
		await renderPage(fetchFn);

		send();
		await screen.findByText(text, { exact: false });
		send();

		await screen.findByText('Survival is removed.');
	});

	it('stops when sending finds it gone or no longer theirs', async () => {
		await renderPage(answering(json(200, SETTINGS), json(404, { error: 'not-found' })));

		send();

		expect(await screen.findByRole('link', { name: 'Go to its Minecraft servers' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
	});

	it('offers Try again when its name could not be loaded', async () => {
		const fetchFn = answering(new Error('offline'), json(200, SETTINGS));
		render(<RemoveBridgePage guildId={GUILD} bridgeId={BRIDGE} fetchFn={fetchFn} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		await screen.findByRole('button', { name: 'Remove' });
	});
});
