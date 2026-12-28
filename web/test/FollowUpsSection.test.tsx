import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FollowUpsSection } from '../src/FollowUpsSection.tsx';
import type { FollowUps } from '../src/followUps.ts';

const GUILD = '123456789012345678';

const UNSET: FollowUps = {
	channel: null,
	pingRoleId: null,
	pingRoleExists: false,
	botCanPing: false,
	followUpDays: 30,
	paused: false,
	channels: [
		{ id: '1', name: 'recruits', botCanPost: true },
		{ id: '2', name: 'staff', botCanPost: false },
	],
	roles: [
		{ id: '9', name: 'Officers', mentionable: true },
		{ id: '8', name: 'Quiet', mentionable: false },
	],
	minDays: 1,
	maxDays: 365,
};

type Answer = { status: number; body: unknown };

/** A fetch answering GETs with `gets` in turn and POSTs with `posts` in turn, the last of each from then on. */
function bot(gets: Answer[], posts: Answer[] = []) {
	const counts = { GET: 0, POST: 0 };
	return vi.fn((_url: string, init?: RequestInit) => {
		const method = init?.method === 'POST' ? 'POST' : 'GET';
		const answers = method === 'POST' ? posts : gets;
		const answer = answers[Math.min(counts[method]++, answers.length - 1)]!;
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
}

async function renderSection(fetchFn: ReturnType<typeof bot>) {
	render(<FollowUpsSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
	await screen.findByRole('button', { name: 'Save follow-ups' });
}

const select = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save follow-ups' });

describe('trial member follow-ups on the FFXIV page (decision 0030)', () => {
	afterEach(() => {
		cleanup();
	});

	it("keeps the form off while it saves, so its answer can't overwrite what was typed meanwhile", async () => {
		let answer: (response: Response) => void = () => {};
		const fetchFn = vi.fn((_url: string, init?: RequestInit) =>
			init?.method === 'POST'
				? new Promise<Response>((resolve) => (answer = resolve))
				: Promise.resolve(new Response(JSON.stringify(UNSET))),
		);
		render(<FollowUpsSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
		await screen.findByRole('button', { name: 'Save follow-ups' });
		fireEvent.change(select('Channel'), { target: { value: '1' } });
		const days = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Days until a follow-up' });

		fireEvent.click(save());

		expect([select('Channel'), select('Ping'), days].map((control) => control.disabled)).toEqual([true, true, true]);
		await act(async () =>
			answer(
				new Response(
					JSON.stringify({ ...UNSET, channel: { state: 'set', id: '1', name: 'recruits', botCanPost: true } }),
				),
			),
		);
		expect([select('Channel'), select('Ping'), days].map((control) => control.disabled)).toEqual([false, false, false]);
	});

	it('sets up follow-ups, saving the channel, role and days whole', async () => {
		const saved: FollowUps = {
			...UNSET,
			channel: { state: 'set', id: '1', name: 'recruits', botCanPost: true },
			pingRoleId: '9',
			pingRoleExists: true,
			botCanPing: true,
			followUpDays: 14,
		};
		const fetchFn = bot([{ status: 200, body: UNSET }], [{ status: 200, body: saved }]);
		await renderSection(fetchFn);
		expect(screen.getByText('Not set up yet: choose a channel for follow-ups.')).toBeTruthy();
		expect(save().disabled).toBe(true);

		fireEvent.change(select('Channel'), { target: { value: '1' } });
		fireEvent.change(select('Ping'), { target: { value: '9' } });
		fireEvent.change(screen.getByRole('spinbutton', { name: 'Days until a follow-up' }), { target: { value: '14' } });
		fireEvent.click(save());

		expect(await screen.findByText('Saved.')).toBeTruthy();
		expect(screen.getByText('Follow-ups go to #recruits.')).toBeTruthy();
		expect(JSON.parse(fetchFn.mock.calls.at(-1)![1]!.body as string)).toEqual({
			channelId: '1',
			pingRoleId: '9',
			followUpDays: 14,
		});
	});

	it('keeps Save off for days out of range', async () => {
		await renderSection(bot([{ status: 200, body: UNSET }]));
		fireEvent.change(select('Channel'), { target: { value: '1' } });

		for (const value of ['0', '366', '1.5', '']) {
			fireEvent.change(screen.getByRole('spinbutton', { name: 'Days until a follow-up' }), { target: { value } });
			expect(save().disabled).toBe(true);
		}
	});

	it('offers to resume paused follow-ups by saving the channel as it is', async () => {
		const paused: FollowUps = {
			...UNSET,
			channel: { state: 'set', id: '1', name: 'recruits', botCanPost: true },
			paused: true,
		};
		await renderSection(bot([{ status: 200, body: paused }]));

		expect(screen.getByText(/Follow-ups are paused/)).toBeTruthy();
		expect(save().disabled).toBe(false);
	});

	it("says when the bot can't post in the channel or reach the role, and a role deleted", async () => {
		await renderSection(
			bot([
				{
					status: 200,
					body: {
						...UNSET,
						channel: { state: 'set', id: '2', name: 'staff', botCanPost: false },
						pingRoleId: '8',
						pingRoleExists: true,
					},
				},
			]),
		);

		expect(screen.getByText(/The bot can't post in #staff/)).toBeTruthy();
		expect(screen.getByText(/The bot may not reach the role/)).toBeTruthy();
		cleanup();

		await renderSection(bot([{ status: 200, body: { ...UNSET, pingRoleId: '7', pingRoleExists: false } }]));
		expect(screen.getByText('The role it pinged was deleted, so it pings no one.')).toBeTruthy();
		expect(select('Ping').value).toBe('');
	});

	it("asks for a channel they can send in when the one set isn't, before Save", async () => {
		await renderSection(
			bot([
				{ status: 200, body: { ...UNSET, channel: { state: 'set', id: '5', name: 'officers', botCanPost: true } } },
			]),
		);

		expect(screen.getByText("You can't send messages in #officers, so choose a channel you can to save.")).toBeTruthy();
		expect(select('Channel').value).toBe('');
		expect(save().disabled).toBe(true);
	});

	it('shows the channels as they are now after a channel is refused, keeping the days typed', async () => {
		const fewer: FollowUps = { ...UNSET, channels: [{ id: '2', name: 'staff', botCanPost: false }] };
		const fetchFn = bot(
			[
				{ status: 200, body: UNSET },
				{ status: 200, body: fewer },
			],
			[{ status: 400, body: { error: 'unusable-channel' } }],
		);
		await renderSection(fetchFn);
		fireEvent.change(select('Channel'), { target: { value: '1' } });
		fireEvent.change(screen.getByRole('spinbutton', { name: 'Days until a follow-up' }), { target: { value: '14' } });
		fireEvent.click(save());

		expect(await screen.findByText(/You can't choose that channel now/)).toBeTruthy();
		expect(screen.queryByRole('option', { name: '#recruits' })).toBeNull();
		expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Days until a follow-up' }).value).toBe('14');
	});

	it("says it's for the server's moderators when the bot answers 404", async () => {
		render(
			<FollowUpsSection
				guildId={GUILD}
				fetchFn={bot([{ status: 404, body: { error: 'not-found' } }]) as unknown as typeof fetch}
			/>,
		);

		expect(await screen.findByText(/this is for the server's moderators and admins/)).toBeTruthy();
	});

	it('says why the bot refused a role, keeping the form', async () => {
		await renderSection(bot([{ status: 200, body: UNSET }], [{ status: 400, body: { error: 'role-not-pingable' } }]));
		fireEvent.change(select('Channel'), { target: { value: '1' } });
		fireEvent.change(select('Ping'), { target: { value: '8' } });
		fireEvent.click(save());

		expect(await screen.findByText(/No one may mention that role/)).toBeTruthy();
		expect(select('Ping').value).toBe('8');
	});

	it('offers Try again when the load failed, and loads on it', async () => {
		const fetchFn = bot([
			{ status: 500, body: {} },
			{ status: 200, body: UNSET },
		]);
		render(<FollowUpsSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
		await screen.findByText('Something went wrong. Please try again.');
		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await screen.findByRole('button', { name: 'Save follow-ups' });
		expect(fetchFn).toHaveBeenCalledTimes(2);
	});

	it('offers Try again when not found, as its page loaded a moment before', async () => {
		const fetchFn = bot([
			{ status: 404, body: {} },
			{ status: 200, body: UNSET },
		]);
		render(<FollowUpsSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
		await screen.findByRole('button', { name: 'Save follow-ups' });
		expect(screen.queryByRole('link', { name: 'Go to the dashboard' })).toBeNull();
	});

	it('sends the signed out to the dashboard instead of offering Try again', async () => {
		render(<FollowUpsSection guildId={GUILD} fetchFn={bot([{ status: 401, body: {} }]) as unknown as typeof fetch} />);
		await screen.findByRole('link', { name: 'Go to the dashboard' });
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
	});
});
