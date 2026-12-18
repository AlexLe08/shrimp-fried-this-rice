import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomePage } from '../src/HomePage.tsx';
import { loadServerList } from '../src/serverList.ts';
import type { ServerPages } from '../src/serverNav.ts';

const GUILD = '123456789012345678';
const OTHER = '223456789012345678';

const ADMIN: ServerPages = {
	settings: true,
	automations: true,
	reminders: true,
	minecraft: true,
	minecraftAccounts: false,
	ffxiv: true,
	collections: true,
};
const NONE: ServerPages = {
	settings: false,
	automations: false,
	reminders: false,
	minecraft: false,
	minecraftAccounts: false,
	ffxiv: false,
	collections: false,
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** A fetch giving each answer in turn, the last one from then on. */
function answering(...answers: (Response | Error)[]) {
	let call = 0;
	return vi.fn(() => {
		const answer = answers[Math.min(call++, answers.length - 1)]!;
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
	}) as unknown as typeof fetch;
}

const signedIn = (servers: unknown[]) => json(200, { user: { name: 'Alex' }, servers });

describe('loadServerList', () => {
	it('asks GET /api/servers, uncached, and gives who is signed in and their servers', async () => {
		const fetchFn = answering(signedIn([{ id: GUILD, name: 'Shrimp Hall', pages: ADMIN }]));

		expect(await loadServerList(fetchFn)).toEqual({
			ok: true,
			value: { user: { name: 'Alex' }, servers: [{ id: GUILD, name: 'Shrimp Hall', pages: ADMIN }] },
		});
		expect(fetchFn).toHaveBeenCalledWith('/api/servers', { cache: 'no-store' });
	});

	it('is signed-out on a 401', async () => {
		expect(await loadServerList(answering(json(401, { error: 'signed-out' })))).toEqual({
			ok: false,
			problem: 'signed-out',
		});
	});

	it.each([
		['no user', json(200, { servers: [] })],
		['a server missing a page', signedIn([{ id: GUILD, name: 'Shrimp Hall', pages: { ...ADMIN, ffxiv: undefined } }])],
		['a server without an id', signedIn([{ name: 'Shrimp Hall', pages: ADMIN }])],
		['no list', json(200, { user: { name: 'Alex' } })],
	])('fails on an answer with %s', async (_case, answer) => {
		expect(await loadServerList(answering(answer))).toEqual({ ok: false, problem: 'failed' });
	});
});

describe('the home page', () => {
	afterEach(() => {
		cleanup();
	});

	it('offers login to a visitor signed out, and no log-out', async () => {
		render(<HomePage fetchFn={answering(json(401, { error: 'signed-out' }))} />);

		const login = await screen.findByRole('link', { name: 'Log in with Discord' });
		expect(login.getAttribute('href')).toBe('/login');
		expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull();
	});

	it('names who is signed in, as text, with a log-out form posting to the bot', async () => {
		render(<HomePage fetchFn={answering(json(200, { user: { name: '<b>Alex</b>' }, servers: [] }))} />);

		expect(await screen.findByText('Signed in as <b>Alex</b>.')).toBeTruthy();
		const form = screen.getByRole('button', { name: 'Log out' }).closest('form')!;
		expect(form.getAttribute('method')).toBe('post');
		expect(form.getAttribute('action')).toBe('/logout');
	});

	it("lists an admin's servers, the name as text, then a link named for each page it may open", async () => {
		render(<HomePage fetchFn={answering(signedIn([{ id: GUILD, name: 'Shrimp Hall', pages: ADMIN }]))} />);

		const reminders = await screen.findByRole('link', { name: 'Reminders' });
		expect(reminders.getAttribute('href')).toBe(`/app/servers/${GUILD}/reminders`);
		const item = reminders.closest('li')!;
		expect(item.textContent).toBe(
			'Shrimp Hall: Reminders · Minecraft servers · Settings · Automations · FFXIV · Collections',
		);
		expect(screen.queryByRole('link', { name: 'Shrimp Hall' })).toBeNull();
		const links = Object.fromEntries(
			[...item.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]),
		);
		expect(links).toEqual({
			Reminders: `/app/servers/${GUILD}/reminders`,
			'Minecraft servers': `/app/servers/${GUILD}/minecraft`,
			Settings: `/app/servers/${GUILD}/settings`,
			Automations: `/app/servers/${GUILD}/automations`,
			FFXIV: `/app/servers/${GUILD}/ffxiv`,
			Collections: `/app/servers/${GUILD}/collections`,
		});
	});

	it("lists a non-admin's servers alike, with only the pages they may open", async () => {
		render(
			<HomePage
				fetchFn={answering(
					signedIn([
						{
							id: GUILD,
							name: 'Shrimp Hall',
							pages: { ...NONE, minecraftAccounts: true, ffxiv: true, collections: true },
						},
						{ id: OTHER, name: 'Other Place', pages: { ...NONE, collections: true } },
					]),
				)}
			/>,
		);

		const [shrimp, other] = await screen.findAllByRole('listitem');
		expect(shrimp!.textContent).toBe('Shrimp Hall: My Minecraft accounts · FFXIV · Collections');
		expect(shrimp!.querySelector('a')!.getAttribute('href')).toBe(`/app/servers/${GUILD}/minecraft/accounts`);
		expect(other!.textContent).toBe('Other Place: Collections');
		expect(other!.querySelector('a')!.getAttribute('href')).toBe(`/app/servers/${OTHER}/collections`);
	});

	it('shows a server name as text, not markup', async () => {
		render(<HomePage fetchFn={answering(signedIn([{ id: GUILD, name: '<i>Shrimp</i>', pages: ADMIN }]))} />);

		const name = await screen.findByText('<i>Shrimp</i>');
		expect(name.tagName).toBe('STRONG');
		expect(name.querySelector('i')).toBeNull();
	});

	it('says why the list is empty', async () => {
		render(<HomePage fetchFn={answering(signedIn([]))} />);

		expect(await screen.findByText(/No servers to show/)).toBeTruthy();
		expect(screen.getByRole('heading', { name: 'Your servers' })).toBeTruthy();
	});

	it("says the bot didn't answer, keeps Log out, and tries again when asked", async () => {
		const fetchFn = answering(new TypeError('Failed to fetch'), signedIn([]));
		render(<HomePage fetchFn={fetchFn} />);

		expect(await screen.findByText(/The bot didn't answer/)).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Log out' })).toBeTruthy();

		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

		expect(await screen.findByText('Signed in as Alex.')).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledTimes(2);
	});

	it('says to wait when the account has made too many requests', async () => {
		render(<HomePage fetchFn={answering(json(429, { error: 'too-many-requests' }))} />);

		expect(await screen.findByText('Too many requests. Wait a minute, then try again.')).toBeTruthy();
	});
});
