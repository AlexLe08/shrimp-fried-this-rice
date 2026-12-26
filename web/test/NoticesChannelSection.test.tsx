import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NoticesChannelSection } from '../src/NoticesChannelSection.tsx';
import type { NoticesChannel, NoticesChannelState } from '../src/noticesChannel.ts';

const GUILD = '123456789012345678';

const CHOICES = [
	{ id: '10', name: 'bot-notices', botCanPost: false },
	{ id: '11', name: 'general', botCanPost: true },
];

const setting = (current: NoticesChannelState): NoticesChannel => ({ current, choices: CHOICES });

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });

/** A fetch answering GETs and POSTs each with their answers in turn, the last from then on. */
function bot(gets: Answer[], posts: Answer[] = []) {
	const counts = { GET: 0, POST: 0 };
	return vi.fn((_url: string, init?: RequestInit) => {
		const method = init?.method === 'POST' ? 'POST' : 'GET';
		const answers = method === 'POST' ? posts : gets;
		const answer = answers[Math.min(counts[method]++, answers.length - 1)]!;
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
}

const posted = (fetchFn: ReturnType<typeof bot>) =>
	fetchFn.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(init?.body as string));

async function renderSection(fetchFn: ReturnType<typeof bot>) {
	render(<NoticesChannelSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
	return screen.findByRole<HTMLSelectElement>('combobox', { name: 'Channel' });
}

const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save channel' });
const optionTexts = (select: HTMLSelectElement) => [...select.options].map((option) => option.textContent);

describe('the notices channel section (decisions 0024 and 0025)', () => {
	afterEach(() => {
		cleanup();
	});

	it("keeps the channel off while it saves, so its answer can't overwrite a choice made meanwhile", async () => {
		let answer: (response: Response) => void = () => {};
		const fetchFn = vi.fn((_url: string, init?: RequestInit) =>
			init?.method === 'POST'
				? new Promise<Response>((resolve) => (answer = resolve))
				: Promise.resolve(new Response(JSON.stringify(setting({ state: 'unset' })))),
		);
		render(<NoticesChannelSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
		const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Channel' });
		fireEvent.change(select, { target: { value: '11' } });

		fireEvent.click(saveButton());

		expect(select.disabled).toBe(true);
		answer(new Response(JSON.stringify(setting({ state: 'set', id: '11', name: 'general', botCanPost: true }))));
		await waitFor(() => expect(select.disabled).toBe(false));
	});

	it("offers None and the admin's channels, marking those the bot can't post in, with nothing to save until a change", async () => {
		const select = await renderSection(bot([ok(setting({ state: 'unset' }))]));

		expect(screen.getByText('No channel is set yet.')).toBeTruthy();
		expect(optionTexts(select)).toEqual(['None', "#bot-notices (the bot can't post here)", '#general']);
		expect(select.value).toBe('');
		expect(saveButton().disabled).toBe(true);
	});

	it('saves the channel chosen, then shows it as set', async () => {
		const fetchFn = bot(
			[ok(setting({ state: 'unset' }))],
			[ok(setting({ state: 'set', id: '11', name: 'general', botCanPost: true }))],
		);
		const select = await renderSection(fetchFn);

		fireEvent.change(select, { target: { value: '11' } });
		fireEvent.click(saveButton());

		expect(await screen.findByText('Saved.')).toBeTruthy();
		expect(screen.getByText('Notices go to #general.')).toBeTruthy();
		expect(posted(fetchFn)).toEqual([{ channelId: '11' }]);
		expect(saveButton().disabled).toBe(true);
	});

	it("says the bot can't post in the channel set, and how to fix it", async () => {
		await renderSection(bot([ok(setting({ state: 'set', id: '10', name: 'bot-notices', botCanPost: false }))]));

		expect(
			screen.getByText(
				"The bot can't post in #bot-notices. In Discord, give the bot View Channel and Send Messages there.",
			),
		).toBeTruthy();
	});

	it("shows a channel set that the admin can't see without its name, which None or a channel of theirs replaces", async () => {
		const fetchFn = bot([ok(setting({ state: 'hidden' }))], [ok(setting({ state: 'unset' }))]);
		const select = await renderSection(fetchFn);

		expect(screen.getByText("It's set to a channel you can't see. Choosing one here replaces it.")).toBeTruthy();
		expect(select.selectedOptions[0]?.textContent).toBe("A channel you can't see");
		expect(saveButton().disabled).toBe(true);

		fireEvent.change(select, { target: { value: '' } });
		fireEvent.click(saveButton());

		await screen.findByText('Saved.');
		expect(posted(fetchFn)).toEqual([{ channelId: null }]);
	});

	it("names a channel set that the admin can view but not send in, which they can't choose themselves", async () => {
		const select = await renderSection(
			bot([ok(setting({ state: 'set', id: '12', name: 'announcements', botCanPost: true }))]),
		);

		expect(screen.getByText('Notices go to #announcements.')).toBeTruthy();
		expect(select.selectedOptions[0]?.textContent).toBe("#announcements (you can't send messages here)");
		expect(saveButton().disabled).toBe(true);
	});

	it('says the channel set was deleted', async () => {
		const select = await renderSection(bot([ok(setting({ state: 'missing' }))]));

		expect(screen.getByText('The channel set was deleted. Choose another.')).toBeTruthy();
		expect(select.selectedOptions[0]?.textContent).toBe('A deleted channel');
	});

	it('on a channel refused as unusable, says so and shows the channels as they are now', async () => {
		const now = { current: { state: 'unset' }, choices: [CHOICES[1]] };
		const fetchFn = bot(
			[ok(setting({ state: 'unset' })), ok(now)],
			[{ status: 400, body: { error: 'unusable-channel' } }],
		);
		const select = await renderSection(fetchFn);

		fireEvent.change(select, { target: { value: '10' } });
		fireEvent.click(saveButton());

		expect(await screen.findByText(/You can't choose that channel now/)).toBeTruthy();
		await waitFor(() => expect(optionTexts(select)).toEqual(['None', '#general']));
	});

	it("says why when the bot couldn't read the admin's channels", async () => {
		render(
			<NoticesChannelSection
				guildId={GUILD}
				fetchFn={bot([{ status: 404, body: { error: 'not-found' } }]) as unknown as typeof fetch}
			/>,
		);

		expect(await screen.findByText(/The bot couldn't read your channels/)).toBeTruthy();
		expect(screen.queryByRole('combobox', { name: 'Channel' })).toBeNull();
	});

	it('offers Try again when the load failed, and loads on it', async () => {
		const fetchFn = bot([
			{ status: 500, body: {} },
			{ status: 200, body: setting({ state: 'unset' }) },
		]);
		render(<NoticesChannelSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
		await screen.findByText('Something went wrong. Please try again.');
		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await screen.findByRole('button', { name: 'Save channel' });
		expect(fetchFn).toHaveBeenCalledTimes(2);
	});

	it('offers Try again when not found, as its page loaded a moment before', async () => {
		const fetchFn = bot([
			{ status: 404, body: {} },
			{ status: 200, body: setting({ state: 'unset' }) },
		]);
		render(<NoticesChannelSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
		await screen.findByRole('button', { name: 'Save channel' });
		expect(screen.queryByRole('link', { name: 'Go to the dashboard' })).toBeNull();
	});

	it('sends the signed out to the dashboard instead of offering Try again', async () => {
		render(
			<NoticesChannelSection guildId={GUILD} fetchFn={bot([{ status: 401, body: {} }]) as unknown as typeof fetch} />,
		);
		await screen.findByRole('link', { name: 'Go to the dashboard' });
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
	});
});
