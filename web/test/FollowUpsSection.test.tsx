import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

describe('trial member follow-ups on the settings page (decision 0030)', () => {
	afterEach(() => {
		cleanup();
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

	it('says why the bot refused a role, keeping the form', async () => {
		await renderSection(bot([{ status: 200, body: UNSET }], [{ status: 400, body: { error: 'role-not-pingable' } }]));
		fireEvent.change(select('Channel'), { target: { value: '1' } });
		fireEvent.change(select('Ping'), { target: { value: '8' } });
		fireEvent.click(save());

		expect(await screen.findByText(/No one may mention that role/)).toBeTruthy();
		expect(select('Ping').value).toBe('8');
	});
});
