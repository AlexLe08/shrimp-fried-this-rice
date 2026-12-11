import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerSettingsPage } from '../src/ServerSettingsPage.tsx';
import type { ServerSettings } from '../src/serverSettings.ts';
import type { CommandAccessReport } from '../src/commandAccess.ts';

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
	isOwner: false,
};

type Answer = { status: number; body: unknown } | 'down';

const ok = (body: unknown): Answer => ({ status: 200, body });

/**
 * A fetch answering the settings' GETs and POSTs each with their answers in
 * turn, the last from then on, and the command access section's GETs with
 * `access` (the bot unable to read Discord, unless given), and the notices
 * channel section's with no channel set and none to choose.
 */
function bot(gets: Answer[], posts: Answer[] = [], access: Answer = { status: 503, body: { error: 'unavailable' } }) {
	const counts = { GET: 0, POST: 0 };
	return vi.fn((url: string, init?: RequestInit) => {
		if (url.endsWith('/collection-settings')) {
			return Promise.resolve(
				new Response(JSON.stringify({ manageServer: false, roleIds: [], choices: [], maxRoles: 10 })),
			);
		}
		if (url.endsWith('/settings/follow-ups')) {
			return Promise.resolve(new Response(JSON.stringify({ error: 'not-found' }), { status: 404 }));
		}
		if (url.endsWith('/settings/reminders')) {
			return Promise.resolve(new Response(JSON.stringify({ enabled: true })));
		}
		if (url.endsWith('/notices-channel')) {
			return Promise.resolve(new Response(JSON.stringify({ current: { state: 'unset' }, choices: [] })));
		}
		if (url.endsWith('/command-access')) {
			if (access === 'down') return Promise.reject(new TypeError('Failed to fetch'));
			return Promise.resolve(new Response(JSON.stringify(access.body), { status: access.status }));
		}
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

	it('gives the owner who sees usernames as a section of the page (decision 0030), loaded on its own', async () => {
		const fetchFn = bot([ok({ ...SETTINGS, isOwner: true })]);
		await renderPage(fetchFn);

		expect(await screen.findByRole('heading', { name: 'Who sees usernames on the collections page' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/collection-settings`, { cache: 'no-store' });
	});

	it('gives every admin trial member follow-ups as a section, loaded on its own (decision 0030)', async () => {
		const fetchFn = bot([ok(SETTINGS)]);
		await renderPage(fetchFn);

		expect(screen.getByRole('heading', { name: 'Trial member follow-ups' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/settings/follow-ups`, { cache: 'no-store' });
	});

	it("gives every admin the reminders' switch as a section (decision 0030)", async () => {
		await renderPage(bot([ok(SETTINGS)]));

		expect(screen.getByRole('heading', { name: 'Reminders' })).toBeTruthy();
		expect(await screen.findByRole('button', { name: 'Turn all reminders off' })).toBeTruthy();
	});

	it("leaves who sees usernames out for an admin who isn't the owner, and doesn't ask for it", async () => {
		const fetchFn = bot([ok(SETTINGS)]);
		await renderPage(fetchFn);

		expect(screen.queryByRole('heading', { name: 'Who sees usernames on the collections page' })).toBeNull();
		expect(fetchFn.mock.calls.some(([url]) => url.endsWith('/collection-settings'))).toBe(false);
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

describe("the settings page's notices channel (decisions 0024 and 0025)", () => {
	afterEach(() => {
		cleanup();
	});

	it('has the section, asked for on its own, beside the roles', async () => {
		const fetchFn = bot([ok(SETTINGS)]);
		await renderPage(fetchFn);

		expect(screen.getByRole('region', { name: 'Notices channel' })).toBeTruthy();
		expect(await screen.findByText('No channel is set yet.')).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/settings/notices-channel`, { cache: 'no-store' });
	});
});

describe("the settings page's command access (decision 0025)", () => {
	afterEach(() => {
		cleanup();
	});

	const REPORT: CommandAccessReport = {
		botName: 'Shrimp',
		commands: [
			{ name: 'reminder', tier: 'admin', registered: true, blocked: [], limitedToChannels: false },
			{
				name: 'recruit',
				tier: 'moderator',
				registered: true,
				blocked: [{ id: '2', name: 'Mods', reason: 'not-allowed' }],
				limitedToChannels: true,
			},
			{
				name: 'collectionadmin',
				tier: 'moderator',
				registered: true,
				blocked: [{ id: '1', name: 'Admins', reason: 'denied' }],
				limitedToChannels: false,
			},
		],
	};
	const accessCalls = (fetchFn: ReturnType<typeof bot>) =>
		fetchFn.mock.calls.filter(([url]) => url.endsWith('/command-access')).length;
	const section = () => screen.getByRole('region', { name: 'Command access' });

	it("names the roles of each command's tier that can't use it, and the step in Integrations", async () => {
		await renderPage(bot([ok(SETTINGS)], [], ok(REPORT)));

		await screen.findByText(/Every one of the admin roles can use it\./);
		const text = section().textContent ?? '';
		expect(text).toMatch(
			/\/recruit, for moderators and admins\. These admin and moderator roles can't use it yet:Mods/,
		);
		expect(text).toMatch(/Discord also turns it off in some channels/);
		expect(text).toMatch(/\/collectionadmin.*Admins \(turned off in Discord\)/);
		expect(text).toMatch(/Server Settings → Integrations, choose Manage beside Shrimp/);
	});

	it('gives no step when every role can use every command', async () => {
		const allowed = { ...REPORT, commands: REPORT.commands.map((command) => ({ ...command, blocked: [] })) };
		await renderPage(bot([ok(SETTINGS)], [], ok(allowed)));

		await screen.findAllByText(/Every one of the/);
		expect(section().textContent).not.toMatch(/Integrations/);
	});

	it("says when no roles of a command's tier are chosen, or Discord doesn't have the command", async () => {
		const none = { ...SETTINGS, adminRoleIds: [], moderatorRoleIds: [] };
		const report = { ...REPORT, commands: [{ ...REPORT.commands[0]!, registered: false }, REPORT.commands[1]!] };
		await renderPage(bot([ok(none)], [], ok(report)));

		expect(await screen.findByText(/Discord doesn't have this command on the bot yet\./)).toBeTruthy();
		expect(screen.getByText(/No admin and moderator roles are chosen yet\./)).toBeTruthy();
	});

	it("gives the step alone when the bot can't read Discord, and checks again when asked", async () => {
		const fetchFn = bot([ok(SETTINGS)]);
		await renderPage(fetchFn);

		expect(await screen.findByText(/couldn't read the commands' permissions from Discord/)).toBeTruthy();
		expect(section().textContent).toMatch(/choose Manage beside the bot/);

		fireEvent.click(screen.getByRole('button', { name: 'Check again' }));

		await waitFor(() => expect(accessCalls(fetchFn)).toBe(2));
	});

	it('checks again after the roles are saved, not while they are only changed', async () => {
		const after = { ...SETTINGS, moderatorRoleIds: ['2', '3'] };
		const fetchFn = bot([ok(SETTINGS)], [ok(after)], ok(REPORT));
		await renderPage(fetchFn);
		await screen.findByText(/Every one of the admin roles can use it\./);

		fireEvent.change(tier('Helpers'), { target: { value: 'moderator' } });
		expect(accessCalls(fetchFn)).toBe(1);
		fireEvent.click(save());

		await screen.findByText(/^Saved\./);
		await waitFor(() => expect(accessCalls(fetchFn)).toBe(2));
	});
});
