import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollectionSettingsPage } from '../src/CollectionSettingsPage.tsx';
import type { UsernameSettings } from '../src/collectionSettings.ts';

const GUILD = '123456789012345678';

const SETTINGS: UsernameSettings = {
	manageServer: false,
	roleIds: ['2'],
	choices: [
		{ id: '1', name: 'Mods' },
		{ id: '2', name: 'Officers' },
		{ id: '3', name: 'Members' },
	],
	maxRoles: 10,
};

type Answer = { status: number; body: unknown } | 'down';

const ok = (body: unknown): Answer => ({ status: 200, body });

/** A fetch answering GETs and POSTs each with their answers in turn, the last from then on. */
function bot(gets: Answer[], posts: Answer[] = []) {
	const counts = { GET: 0, POST: 0 };
	const fetchFn = vi.fn((_url: string, init?: RequestInit) => {
		const method = init?.method === 'POST' ? 'POST' : 'GET';
		const answers = method === 'POST' ? posts : gets;
		const answer = answers[Math.min(counts[method]++, answers.length - 1)];
		if (answer === undefined || answer === 'down') return Promise.reject(new TypeError('Failed to fetch'));
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
	return fetchFn;
}

function posted(fetchFn: ReturnType<typeof bot>): unknown[] {
	return fetchFn.mock.calls
		.filter(([, init]) => init?.method === 'POST')
		.map(([, init]) => JSON.parse(init?.body as string));
}

async function renderPage(fetchFn: ReturnType<typeof bot>) {
	render(<CollectionSettingsPage guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
	await screen.findByRole('button', { name: 'Save' });
}

const checkbox = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });

describe("the owner's collection settings page", () => {
	afterEach(() => {
		cleanup();
	});

	it('shows the saved setting, the roles offered and how many are chosen', async () => {
		await renderPage(bot([ok(SETTINGS)]));

		expect(checkbox('Members with Manage Server').checked).toBe(false);
		expect(checkbox('Mods').checked).toBe(false);
		expect(checkbox('Officers').checked).toBe(true);
		expect(screen.getByText('Roles (1 of 10 chosen)')).toBeTruthy();
		expect(save().disabled).toBe(true);
	});

	it('saves the setting whole and says so', async () => {
		const after = { ...SETTINGS, manageServer: true, roleIds: ['2', '1'] };
		const fetchFn = bot([ok(SETTINGS)], [ok(after)]);
		await renderPage(fetchFn);

		fireEvent.click(checkbox('Members with Manage Server'));
		fireEvent.click(checkbox('Mods'));
		expect(save().disabled).toBe(false);
		fireEvent.click(save());

		expect(await screen.findByText(/^Saved\./)).toBeTruthy();
		expect(posted(fetchFn)).toEqual([{ manageServer: true, roleIds: ['2', '1'] }]);
		expect(save().disabled).toBe(true);
	});

	it('has nothing to save once a change is undone', async () => {
		await renderPage(bot([ok(SETTINGS)]));

		fireEvent.click(checkbox('Officers'));
		fireEvent.click(checkbox('Officers'));

		expect(save().disabled).toBe(true);
	});

	it('offers no more roles once the most are chosen, but lets one go', async () => {
		await renderPage(bot([ok({ ...SETTINGS, maxRoles: 2 })]));

		fireEvent.click(checkbox('Mods'));

		expect(screen.getByText('Roles (2 of 2 chosen)')).toBeTruthy();
		expect(checkbox('Members').disabled).toBe(true);
		expect(checkbox('Mods').disabled).toBe(false);

		fireEvent.click(checkbox('Mods'));

		expect(checkbox('Members').disabled).toBe(false);
	});

	it('says when the server has no roles to choose', async () => {
		await renderPage(bot([ok({ ...SETTINGS, roleIds: [], choices: [] })]));

		expect(screen.getByText('The server has no roles to choose.')).toBeTruthy();
	});

	it('after a role is refused as gone, reloads the roles and keeps the other choices', async () => {
		const reloaded = { ...SETTINGS, choices: SETTINGS.choices.filter((choice) => choice.id !== '1') };
		const fetchFn = bot([ok(SETTINGS), ok(reloaded)], [{ status: 400, body: { error: 'unknown-role' } }]);
		await renderPage(fetchFn);

		fireEvent.click(checkbox('Members with Manage Server'));
		fireEvent.click(checkbox('Mods'));
		fireEvent.click(save());

		expect(await screen.findByText(/A role you chose is no longer in the server/)).toBeTruthy();
		expect(screen.queryByRole('checkbox', { name: 'Mods' })).toBeNull();
		expect(checkbox('Officers').checked).toBe(true);
		expect(checkbox('Members with Manage Server').checked).toBe(true);
		expect(save().disabled).toBe(false);
	});

	it('says why, rather than that the list is up to date, when reloading the roles after one is refused fails', async () => {
		const fetchFn = bot([ok(SETTINGS), 'down'], [{ status: 400, body: { error: 'unknown-role' } }]);
		await renderPage(fetchFn);

		fireEvent.click(checkbox('Mods'));
		fireEvent.click(save());

		expect(await screen.findByText(/The bot didn't answer/)).toBeTruthy();
		expect(screen.queryByText(/The list is up to date now/)).toBeNull();
		expect(checkbox('Mods').checked).toBe(true);
	});

	it('takes no changes while a save is under way, which its answer would overwrite', async () => {
		let answer: (response: Response) => void = () => {};
		const fetchFn = vi.fn((_url: string, init?: RequestInit) =>
			init?.method === 'POST'
				? new Promise<Response>((resolve) => (answer = resolve))
				: Promise.resolve(new Response(JSON.stringify(SETTINGS))),
		);
		render(<CollectionSettingsPage guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
		await screen.findByRole('button', { name: 'Save' });

		fireEvent.click(checkbox('Mods'));
		fireEvent.click(save());

		expect(checkbox('Members').matches(':disabled')).toBe(true);
		expect(checkbox('Members with Manage Server').matches(':disabled')).toBe(true);

		answer(new Response(JSON.stringify({ ...SETTINGS, roleIds: ['2', '1'] })));

		expect(await screen.findByText(/^Saved\./)).toBeTruthy();
		expect(checkbox('Members').matches(':disabled')).toBe(false);
	});

	it.each([
		[{ status: 401, body: { error: 'signed-out' } }, /You're signed out/],
		[{ status: 404, body: { error: 'not-found' } }, /^Not found\./],
		[{ status: 429, body: { error: 'too-many-requests' } }, /Too many requests/],
		[{ status: 400, body: { error: 'too-many-roles' } }, 'You can choose at most 10 roles.'],
		['down' as const, /The bot didn't answer/],
	])('keeps the changes and says why when a save is refused (%j)', async (answer, text) => {
		await renderPage(bot([ok(SETTINGS)], [answer]));

		fireEvent.click(checkbox('Mods'));
		fireEvent.click(save());

		expect(await screen.findByText(text)).toBeTruthy();
		expect(checkbox('Mods').checked).toBe(true);
		expect(save().disabled).toBe(false);
	});

	it.each([
		[{ status: 401, body: { error: 'signed-out' } }, /You're signed out/],
		[{ status: 404, body: { error: 'not-found' } }, /^Not found\./],
	])('sends a visitor who may not load it to the dashboard (%j)', async (answer, text) => {
		render(<CollectionSettingsPage guildId={GUILD} fetchFn={bot([answer]) as unknown as typeof fetch} />);

		expect(await screen.findByText(text)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Go to the dashboard' }).getAttribute('href')).toBe('/');
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
	});

	it("offers to try again when the bot didn't answer", async () => {
		const fetchFn = bot(['down', ok(SETTINGS)]);
		render(<CollectionSettingsPage guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		await waitFor(() => expect(checkbox('Officers').checked).toBe(true));
	});
});
