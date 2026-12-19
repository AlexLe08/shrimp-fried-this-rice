import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BridgeSettingsPage } from '../src/BridgeSettingsPage.tsx';
import type { BridgeSettings } from '../src/bridgeSettings.ts';

const GUILD = '123456789012345678';
const BRIDGE = 'AbCdEfGhIjKlMnOpQr_-12';
const SAVE_URL = `/api/servers/${GUILD}/minecraft/bridges/${BRIDGE}/settings`;

function settings(
	change: Partial<BridgeSettings['settings']> = {},
	rest: Partial<BridgeSettings> = {},
): BridgeSettings {
	return {
		id: BRIDGE,
		settings: {
			serverName: 'Survival',
			prefix: '[Discord]',
			colour: '#5865F2',
			defaultPicture: '',
			hiddenPosts: [],
			down: { reactions: true, notice: true, noticeGapMinutes: 10, emoji: '⛔' },
			...change,
		},
		gapMinutes: { min: 1, max: 1440 },
		missingToMark: [],
		markEmojiUnknown: false,
		...rest,
	};
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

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
		.filter(([url]) => url === SAVE_URL)
		.map(([, init]) => JSON.parse((init as RequestInit).body as string) as Record<string, unknown>);

async function renderPage(fetchFn: typeof fetch) {
	render(<BridgeSettingsPage guildId={GUILD} bridgeId={BRIDGE} fetchFn={fetchFn} />);
	await screen.findByRole('button', { name: 'Save' });
}

const input = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const checkbox = (label: RegExp) => screen.getByRole('checkbox', { name: label }) as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe("a Minecraft server's settings page", () => {
	afterEach(() => {
		cleanup();
	});

	it('shows the saved settings in the form, named in its heading, with the config’s default picture chosen', async () => {
		await renderPage(answering(json(200, settings({ serverName: '<b>Survival</b>' }))));

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("<b>Survival</b>'s settings");
		expect(input(/^Name/).value).toBe('<b>Survival</b>');
		expect(input(/^Prefix/).value).toBe('[Discord]');
		expect(input(/^Colour/).value).toBe('#5865F2');
		expect((screen.getByLabelText(/^Players' picture/) as HTMLSelectElement).value).toBe('');
		expect(input(/^With this emoji/).value).toBe('⛔');
		expect(input(/^At most once every/).value).toBe('10');
		expect(input(/^At most once every/).min).toBe('1');
		expect(input(/^At most once every/).max).toBe('1440');
		expect(document.querySelector('b')).toBeNull();
	});

	it('shows a switch per kind of post, ticked unless turned off', async () => {
		await renderPage(answering(json(200, settings({ hiddenPosts: ['deaths'] }))));

		const posts = screen.getByRole('group', { name: /^Posted in its chat channel/ });
		expect(posts.querySelectorAll('input[type="checkbox"]')).toHaveLength(8);
		expect(checkbox(/^Players joining/).checked).toBe(true);
		expect(checkbox(/^Players' deaths/).checked).toBe(false);
	});

	it('saves the whole form, the switches as set, and shows the settings answered', async () => {
		const saved = settings({ serverName: 'Creative', hiddenPosts: ['joins'], defaultPicture: 'skin' });
		const fetchFn = answering(json(200, settings()), json(200, saved));
		await renderPage(fetchFn);

		fireEvent.change(input(/^Name/), { target: { value: ' Creative ' } });
		fireEvent.change(screen.getByLabelText(/^Players' picture/), { target: { value: 'skin' } });
		fireEvent.click(checkbox(/^Players joining/));
		fireEvent.click(checkbox(/^React to each message/));
		fireEvent.change(input(/^At most once every/), { target: { value: '45' } });
		save();

		expect(await screen.findByText(/^Saved\. Its helper applies them/)).toBeTruthy();
		expect(sentBodies(fetchFn)).toEqual([
			{
				serverName: ' Creative ',
				prefix: '[Discord]',
				colour: '#5865F2',
				defaultPicture: 'skin',
				hiddenPosts: ['joins'],
				down: { reactions: false, notice: true, noticeGapMinutes: '45', emoji: '⛔' },
			},
		]);
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Creative's settings");
		expect(input(/^Name/).value).toBe('Creative');
		expect(checkbox(/^React to each message/).checked).toBe(true);
	});

	it('locks the form while saving, as the answer replaces it', async () => {
		let answer: (response: Response) => void = () => {};
		const fetchFn = vi.fn((url: string) =>
			url === SAVE_URL
				? new Promise<Response>((resolve) => (answer = resolve))
				: Promise.resolve(json(200, settings())),
		) as unknown as typeof fetch;
		await renderPage(fetchFn);

		save();

		expect(input(/^Name/).disabled).toBe(true);
		// Disabled by its fieldset, which the property doesn't reflect.
		expect(checkbox(/^Players joining/).matches(':disabled')).toBe(true);
		expect(screen.getByRole('button', { name: 'Saving…' })).toBeTruthy();
		answer(json(200, settings()));
		expect(await screen.findByText(/^Saved\./)).toBeTruthy();
		expect(input(/^Name/).disabled).toBe(false);
	});

	it('says every field refused, keeping what was typed and switched', async () => {
		const fetchFn = answering(
			json(200, settings()),
			json(400, { error: 'refused', refused: ['prefix', 'downNoticeGapMinutes'] }),
		);
		await renderPage(fetchFn);

		fireEvent.change(input(/^Prefix/), { target: { value: '<b>' } });
		fireEvent.click(checkbox(/^Players leaving/));
		save();

		const said = await screen.findByText(/^Nothing was saved\./);
		expect(said.textContent).toContain('The prefix must be');
		expect(said.textContent).toContain('from 1 to 1440');
		expect(said.textContent).not.toContain('The name must be');
		expect(input(/^Prefix/).value).toBe('<b>');
		expect(checkbox(/^Players leaving/).checked).toBe(false);
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Survival's settings");
	});

	it('says when the bot didn’t answer a save, keeping the form', async () => {
		await renderPage(answering(json(200, settings()), new Error('offline')));

		fireEvent.change(input(/^Colour/), { target: { value: 'gold' } });
		save();

		expect(await screen.findByText(/^The bot didn't answer/)).toBeTruthy();
		expect(input(/^Colour/).value).toBe('gold');
	});

	it('names what the bot lacks to react, with the emoji saved', async () => {
		const answer = settings(
			{ down: { reactions: true, notice: true, noticeGapMinutes: 10, emoji: '🚫' } },
			{ missingToMark: ['AddReactions'] },
		);
		await renderPage(answering(json(200, answer)));

		expect(screen.getByText(/^The bot needs Add Reactions in its chat channel to react 🚫/)).toBeTruthy();
		expect(screen.queryByText(/doesn't know/)).toBeNull();
	});

	it('says when Discord refused the emoji saved as unknown, so ⛔ stands in', async () => {
		const answer = settings(
			{ down: { reactions: true, notice: false, noticeGapMinutes: 10, emoji: '🫨' } },
			{ markEmojiUnknown: true },
		);
		await renderPage(answering(json(200, answer)));

		expect(
			screen.getByText("Discord doesn't know 🫨 as an emoji, so the bot reacts ⛔ instead. Pick another one below."),
		).toBeTruthy();
		expect(screen.queryByText(/^The bot needs/)).toBeNull();
	});

	it("links its players' pictures and links, still the bot's own page, and its Minecraft servers", async () => {
		await renderPage(answering(json(200, settings())));

		expect(screen.getByRole('link', { name: "Players' pictures and linked players" }).getAttribute('href')).toBe(
			`/servers/${GUILD}/minecraft/bridges/${BRIDGE}`,
		);
		expect(screen.getByRole('link', { name: 'Back to its Minecraft servers' }).getAttribute('href')).toBe(
			`/app/servers/${GUILD}/minecraft`,
		);
	});

	it('offers its Minecraft servers for a bridge not found, and Try again when the bot didn’t answer', async () => {
		render(
			<BridgeSettingsPage guildId={GUILD} bridgeId={BRIDGE} fetchFn={answering(json(404, { error: 'not-found' }))} />,
		);
		expect((await screen.findByRole('link', { name: 'Go to its Minecraft servers' })).getAttribute('href')).toBe(
			`/app/servers/${GUILD}/minecraft`,
		);
		cleanup();

		const fetchFn = answering(new Error('offline'), json(200, settings()));
		render(<BridgeSettingsPage guildId={GUILD} bridgeId={BRIDGE} fetchFn={fetchFn} />);
		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
		expect(await screen.findByRole('button', { name: 'Save' })).toBeTruthy();
	});
});
