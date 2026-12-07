import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerSettingsPage } from '../src/ServerSettingsPage.tsx';
import type { ServerSettings } from '../src/serverSettings.ts';

const GUILD = '123456789012345678';

const SETTINGS: ServerSettings = {
	manageServerIsAdmin: false,
	adminRoleIds: ['1'],
	moderatorRoleIds: ['2'],
	choices: [
		{ id: '1', name: 'Admins' },
		{ id: '2', name: 'Mods' },
		{ id: '3', name: 'Helpers' },
	],
	maxRoles: 10,
	canChangeAdmins: true,
};

type Answer = { status: number; body: unknown } | 'down';

const ok = (body: unknown): Answer => ({ status: 200, body });

/** A fetch answering GETs and POSTs each with their answers in turn, the last from then on. */
function bot(gets: Answer[], posts: Answer[] = []) {
	const counts = { GET: 0, POST: 0 };
	return vi.fn((_url: string, init?: RequestInit) => {
		const method = init?.method === 'POST' ? 'POST' : 'GET';
		const answers = method === 'POST' ? posts : gets;
		const answer = answers[Math.min(counts[method]++, answers.length - 1)];
		if (answer === undefined || answer === 'down') return Promise.reject(new TypeError('Failed to fetch'));
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
}

function posted(fetchFn: ReturnType<typeof bot>): unknown[] {
	return fetchFn.mock.calls
		.filter(([, init]) => init?.method === 'POST')
		.map(([, init]) => JSON.parse(init?.body as string));
}

async function renderPage(fetchFn: ReturnType<typeof bot>) {
	render(<ServerSettingsPage guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
	await screen.findByRole('button', { name: 'Save' });
}

const tier = (role: string) => screen.getByRole<HTMLSelectElement>('combobox', { name: role });
const option = (role: string, value: string) =>
	[...tier(role).options].find((candidate) => candidate.value === value) as HTMLOptionElement;
const manageServer = () =>
	screen.getByRole<HTMLInputElement>('checkbox', { name: 'Members with Manage Server are admins' });
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });

describe('the server settings page (decision 0025)', () => {
	afterEach(() => {
		cleanup();
	});

	it('shows each role in its tier, the switch, and how many of each are chosen', async () => {
		await renderPage(bot([ok(SETTINGS)]));

		expect(tier('Admins').value).toBe('admin');
		expect(tier('Mods').value).toBe('moderator');
		expect(tier('Helpers').value).toBe('none');
		expect(manageServer().checked).toBe(false);
		expect(screen.getByText('Roles (1 of 10 admin, 1 of 10 moderator)')).toBeTruthy();
		expect(save().disabled).toBe(true);
	});

	it('saves the switch and tiers whole, a role moved joining the end of its new tier, and says so', async () => {
		const after = { ...SETTINGS, manageServerIsAdmin: true, adminRoleIds: ['1', '2'], moderatorRoleIds: ['3'] };
		const fetchFn = bot([ok(SETTINGS)], [ok(after)]);
		await renderPage(fetchFn);

		fireEvent.click(manageServer());
		fireEvent.change(tier('Mods'), { target: { value: 'admin' } });
		fireEvent.change(tier('Helpers'), { target: { value: 'moderator' } });
		fireEvent.click(save());

		expect(await screen.findByText(/^Saved\./)).toBeTruthy();
		expect(posted(fetchFn)).toEqual([{ manageServerIsAdmin: true, adminRoleIds: ['1', '2'], moderatorRoleIds: ['3'] }]);
		expect(save().disabled).toBe(true);
	});

	it('has nothing to save once a change is undone', async () => {
		await renderPage(bot([ok(SETTINGS)]));

		fireEvent.change(tier('Helpers'), { target: { value: 'moderator' } });
		expect(save().disabled).toBe(false);
		fireEvent.change(tier('Helpers'), { target: { value: 'none' } });

		expect(save().disabled).toBe(true);
	});

	it("greys out the admins for an admin who isn't the owner or an Administrator, leaving them the moderators", async () => {
		const settings = { ...SETTINGS, canChangeAdmins: false };
		const after = { ...settings, moderatorRoleIds: ['2', '3'] };
		const fetchFn = bot([ok(settings)], [ok(after)]);
		await renderPage(fetchFn);

		expect(screen.getByText(/Only the server's owner and Administrators can change who the admins are/)).toBeTruthy();
		// Through its fieldset, which leaves the input's own property alone.
		expect(manageServer().matches(':disabled')).toBe(true);
		expect(tier('Admins').disabled).toBe(true);
		expect(option('Mods', 'admin').disabled).toBe(true);
		expect(option('Helpers', 'admin').disabled).toBe(true);

		fireEvent.change(tier('Helpers'), { target: { value: 'moderator' } });
		fireEvent.click(save());

		await screen.findByText(/^Saved\./);
		expect(posted(fetchFn)).toEqual([
			{ manageServerIsAdmin: false, adminRoleIds: ['1'], moderatorRoleIds: ['2', '3'] },
		]);
	});

	it('offers no more roles to a tier once it is full', async () => {
		await renderPage(bot([ok({ ...SETTINGS, maxRoles: 1 })]));

		expect(option('Helpers', 'admin').disabled).toBe(true);
		expect(option('Helpers', 'moderator').disabled).toBe(true);
		expect(option('Admins', 'admin').disabled).toBe(false);
	});

	it('starts again from what is saved when the bot says the admins are no longer theirs to change', async () => {
		const now = { ...SETTINGS, canChangeAdmins: false };
		const fetchFn = bot([ok(SETTINGS), ok(now)], [{ status: 403, body: { error: 'admins-not-yours' } }]);
		await renderPage(fetchFn);

		fireEvent.change(tier('Mods'), { target: { value: 'admin' } });
		fireEvent.click(save());

		expect(
			await screen.findByText(
				/Only the server's owner and Administrators can change the admins, and you no longer can/,
			),
		).toBeTruthy();
		expect(tier('Mods').value).toBe('moderator');
		expect(tier('Admins').disabled).toBe(true);
	});

	it("keeps a non-changer's moderator changes when the admins changed meanwhile, taking the admins and others' changes as they are now", async () => {
		const settings = { ...SETTINGS, canChangeAdmins: false };
		// Meanwhile the owner turned the switch on and someone took Mods off the moderators.
		const now = { ...settings, manageServerIsAdmin: true, moderatorRoleIds: [] };
		const fetchFn = bot(
			[ok(settings), ok(now)],
			[{ status: 403, body: { error: 'admins-not-yours' } }, ok({ ...now, moderatorRoleIds: ['3'] })],
		);
		await renderPage(fetchFn);

		fireEvent.change(tier('Helpers'), { target: { value: 'moderator' } });
		fireEvent.click(save());

		expect(await screen.findByText(/Someone changed the admins since you opened this page/)).toBeTruthy();
		expect(tier('Helpers').value).toBe('moderator');
		expect(tier('Mods').value).toBe('none');
		expect(manageServer().checked).toBe(true);

		fireEvent.click(save());
		await screen.findByText(/^Saved\./);
		expect(posted(fetchFn)[1]).toEqual({ manageServerIsAdmin: true, adminRoleIds: ['1'], moderatorRoleIds: ['3'] });
	});

	it("sends the admins as they are now after a role went, for one who can't change them", async () => {
		const settings = { ...SETTINGS, canChangeAdmins: false };
		const now = {
			...settings,
			manageServerIsAdmin: true,
			choices: settings.choices.filter((choice) => choice.id !== '3'),
		};
		const fetchFn = bot([ok(settings), ok(now)], [{ status: 400, body: { error: 'unknown-role' } }, ok(now)]);
		await renderPage(fetchFn);

		fireEvent.change(tier('Mods'), { target: { value: 'none' } });
		fireEvent.change(tier('Helpers'), { target: { value: 'moderator' } });
		fireEvent.click(save());
		await screen.findByText(/A role you chose is no longer in the server/);
		fireEvent.click(save());

		await screen.findByText(/^Saved\./);
		expect(posted(fetchFn)[1]).toEqual({ manageServerIsAdmin: true, adminRoleIds: ['1'], moderatorRoleIds: [] });
	});

	it("keeps the admin roles' order in a non-changer's save", async () => {
		const settings = { ...SETTINGS, adminRoleIds: ['3', '1'], canChangeAdmins: false };
		const fetchFn = bot([ok(settings)], [ok(settings)]);
		await renderPage(fetchFn);

		fireEvent.change(tier('Mods'), { target: { value: 'none' } });
		fireEvent.click(save());

		await screen.findByText(/^Saved\./);
		expect(posted(fetchFn)).toEqual([{ manageServerIsAdmin: false, adminRoleIds: ['3', '1'], moderatorRoleIds: [] }]);
	});

	it('keeps the other choices when a chosen role has gone, taking only it off', async () => {
		const gone = { ...SETTINGS, choices: SETTINGS.choices.filter((choice) => choice.id !== '3') };
		const fetchFn = bot([ok(SETTINGS), ok(gone)], [{ status: 400, body: { error: 'unknown-role' } }]);
		await renderPage(fetchFn);

		fireEvent.click(manageServer());
		fireEvent.change(tier('Helpers'), { target: { value: 'moderator' } });
		fireEvent.click(save());

		expect(await screen.findByText(/A role you chose is no longer in the server/)).toBeTruthy();
		expect(screen.queryByRole('combobox', { name: 'Helpers' })).toBeNull();
		expect(manageServer().checked).toBe(true);
	});

	it.each([
		[{ status: 404, body: { error: 'not-found' } } as Answer, /This page is for a server's admins/],
		[{ status: 401, body: { error: 'signed-out' } } as Answer, /You're signed out/],
	])('says why it can not load, linking the dashboard', async (answer, text) => {
		render(<ServerSettingsPage guildId={GUILD} fetchFn={bot([answer]) as unknown as typeof fetch} />);

		expect(await screen.findByText(text)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toBeTruthy();
	});

	it('offers to try again when the bot did not answer, and loads then', async () => {
		render(<ServerSettingsPage guildId={GUILD} fetchFn={bot(['down', ok(SETTINGS)]) as unknown as typeof fetch} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		await waitFor(() => expect(tier('Admins').value).toBe('admin'));
	});
});
