import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomationsPage } from '../src/AutomationsPage.tsx';
import type { AutomationSummary, AutomationsPage as PageData } from '../src/automations.ts';
import { FakeEventSource } from './fakeEventSource.ts';

const GUILD = '123456789012345678';
const GUEST = '111111111111111111';
const GENERAL = '333333333333333333';

function automation(changes: Partial<AutomationSummary> = {}): AutomationSummary {
	return {
		id: 7,
		name: 'Guest check-in',
		spec: {
			version: 1,
			trigger: { kind: 'role_gained', roleId: GUEST },
			conditions: [{ kind: 'is_bot', value: false }],
			steps: [
				{ kind: 'wait', minutes: 43200 },
				{ kind: 'check', condition: { kind: 'has_roles', roleIds: [GUEST], match: 'any' } },
				{ kind: 'post', channelId: GENERAL, message: '{user}, still a guest?' },
			],
			botChangesTrigger: true,
		},
		editable: true,
		enabled: true,
		pausedReason: null,
		updatedAt: 0,
		runsUnderWay: 2,
		...changes,
	};
}

function page(automations: AutomationSummary[] = [automation()]): PageData {
	return {
		automations,
		roles: [{ id: GUEST, name: 'Guest', canGive: true, botCanGive: true }],
		botManagesRoles: true,
		channels: [{ id: GENERAL, name: 'general', botCanPost: true }],
		limits: {},
	};
}

type Answer = { status: number; body: unknown };

function renderPage(answer: Answer = { status: 200, body: page() }, hold?: Promise<unknown>) {
	const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
		if (hold) await hold;
		return new Response(JSON.stringify(answer.body), { status: answer.status });
	});
	render(
		<AutomationsPage
			guildId={GUILD}
			fetchFn={fetchFn as unknown as typeof fetch}
			EventSourceImpl={FakeEventSource as unknown as typeof EventSource}
		/>,
	);
	return { fetchFn };
}

const stream = () => FakeEventSource.opened.at(-1)!;
const send = (data: PageData) => act(() => stream().send('page', data));
const card = (name: string) => screen.getByRole('heading', { name }).closest('li')!;

beforeEach(() => {
	FakeEventSource.opened = [];
});

afterEach(() => {
	cleanup();
});

describe('the Automations page', () => {
	it("opens the server's stream, and says it's loading until the first page", () => {
		renderPage();

		expect(stream().url).toBe(`/api/servers/${GUILD}/automations/events`);
		expect(screen.getByText('Loading the automations…')).toBeTruthy();
	});

	it('shows each automation in words: its state, trigger, conditions, steps and members part way through', () => {
		renderPage();
		send(page());

		const shown = within(card('Guest check-in'));
		expect(shown.getByText('On.')).toBeTruthy();
		expect(shown.getByText("When a member gets @Guest, if they're not a bot:")).toBeTruthy();
		expect(shown.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
			'Wait 30 days',
			'Stop unless they have @Guest',
			'Post in #general: “{user}, still a guest?”',
		]);
		expect(shown.getByText('2 members part way through it now.')).toBeTruthy();
		expect(screen.getByText('Live: changes show here as they happen, whoever makes them.')).toBeTruthy();
	});

	it('says when there are none', () => {
		renderPage();
		send(page([]));

		expect(screen.getByText('This server has no automations yet.')).toBeTruthy();
	});

	it("shows a paused one's reason, and Resume switches it on", async () => {
		const { fetchFn } = renderPage({ status: 200, body: page() });
		send(page([automation({ pausedReason: 'channel 333 was deleted' })]));

		const shown = within(card('Guest check-in'));
		expect(shown.getByText(/Paused: channel 333 was deleted\. Once that's fixed, resume it\./)).toBeTruthy();
		await act(async () => fireEvent.click(shown.getByRole('button', { name: 'Resume' })));

		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/automations/7/enabled`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"enabled":true}',
		});
		expect(within(card('Guest check-in')).getByText('On.')).toBeTruthy();
	});

	it('switches one off, showing the page the bot answers with', async () => {
		const { fetchFn } = renderPage({ status: 200, body: page([automation({ enabled: false })]) });
		send(page());

		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Switch off' })));

		expect(fetchFn.mock.calls[0]?.[1]?.body).toBe('{"enabled":false}');
		expect(screen.getByText('Off: it does nothing until switched on.')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Switch on' })).toBeTruthy();
	});

	it("says why switching on was refused: a role the admin can't give", async () => {
		renderPage({ status: 400, body: { error: 'role-not-yours', roleId: GUEST } });
		send(page([automation({ enabled: false })]));

		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Switch on' })));

		expect(screen.getByText(/only an admin above that role can switch it on/)).toBeTruthy();
	});

	it('disables its buttons while a change is under way', async () => {
		let release!: () => void;
		const hold = new Promise<void>((resolve) => {
			release = resolve;
		});
		renderPage({ status: 200, body: page() }, hold);
		send(page());

		fireEvent.click(screen.getByRole('button', { name: 'Switch off' }));

		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Switch off' }).disabled).toBe(true);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' }).disabled).toBe(true);
		await act(async () => release());
	});

	it('says what was done, in a live region that was there all along', async () => {
		renderPage({ status: 200, body: page([automation({ enabled: false })]) });
		send(page());
		const region = document.querySelector('p.visually-hidden')!;
		expect(region.textContent).toBe('');

		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Switch off' })));

		expect(region.textContent).toBe('Switched off Guest check-in.');
	});

	it("doesn't show an action's answer over a newer page the stream brought meanwhile", async () => {
		let release!: () => void;
		const hold = new Promise<void>((resolve) => {
			release = resolve;
		});
		// The answer predates the runner pausing it, which the stream brings while the answer is out.
		renderPage({ status: 200, body: page([automation({ enabled: false })]) }, hold);
		send(page());

		fireEvent.click(screen.getByRole('button', { name: 'Switch off' }));
		send(page([automation({ enabled: false, pausedReason: 'channel 333 was deleted' })]));
		await act(async () => release());

		expect(screen.getByText(/Paused: channel 333 was deleted/)).toBeTruthy();
	});

	it("says so when it isn't there any more, or they're no longer an admin", async () => {
		renderPage({ status: 404, body: { error: 'not-found' } });
		send(page());

		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Switch off' })));

		expect(
			screen.getByText(/Automations are for the server's admins, and this one may have been deleted/),
		).toBeTruthy();
	});

	describe('deleting', () => {
		it('asks first, naming the members part way through, with focus on the question', () => {
			const { fetchFn } = renderPage();
			send(page());

			fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

			expect(
				screen.getByText('Delete Guest check-in? The 2 members part way through it stop where they are.'),
			).toBeTruthy();
			expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
			// The confirming Delete is the danger form; the one that asked wasn't.
			expect(screen.getByRole('button', { name: 'Delete' }).className).toBe('button-danger');
			expect(fetchFn).not.toHaveBeenCalled();
		});

		it('goes back to the Delete button on Cancel', () => {
			renderPage();
			send(page());

			fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
			fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

			expect(screen.queryByText(/Delete Guest check-in\?/)).toBeNull();
			expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
		});

		it('deletes on the second Delete, showing the page without it', async () => {
			const { fetchFn } = renderPage({ status: 200, body: { deleted: true, ...page([]) } });
			send(page());

			fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
			await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })));

			expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/automations/7/delete`, expect.anything());
			expect(screen.getByText('This server has no automations yet.')).toBeTruthy();
			// Its button has gone with it, so focus moves to the top of the page, and the deletion is said.
			expect(document.activeElement).toBe(screen.getByText(/^Live:/));
			expect(screen.getByText('Deleted Guest check-in.')).toBeTruthy();
		});
	});

	it("shows a post in a channel the admin can't see as hidden, and says only another admin can change it", () => {
		renderPage();
		send(
			page([
				automation({
					editable: false,
					spec: { ...automation().spec, steps: [{ kind: 'post', hidden: true }] },
				}),
			]),
		);

		const shown = within(card('Guest check-in'));
		expect(shown.getByText("Post in a channel you can't see")).toBeTruthy();
		expect(shown.getByText(/only an admin who can see it may change it/)).toBeTruthy();
	});

	it('stops, and says why, once the stream ends: no longer an admin', () => {
		renderPage();
		send(page());

		act(() => stream().send('end', { reason: 'not-found' }));

		expect(screen.getByText(/You're no longer an admin of this server/)).toBeTruthy();
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Switch off' }).disabled).toBe(true);
	});

	it("stops on data it can't show, and offers a reload, not a way home in the same old site", () => {
		const reload = vi.fn();
		vi.stubGlobal('location', { ...window.location, reload });
		renderPage();

		act(() => stream().send('page', { automations: 'none' }));

		expect(screen.getByText(/can't show what the bot sent, so it has stopped updating/)).toBeTruthy();
		expect(screen.queryByRole('link', { name: 'Go to your servers' })).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
		expect(reload).toHaveBeenCalledOnce();
		vi.unstubAllGlobals();
	});
});

describe('the editor', () => {
	const fill = (label: RegExp | string, value: string) =>
		fireEvent.change(screen.getByLabelText(label), { target: { value } });

	it('creates the role check-in from its template, the role chosen once', async () => {
		const { fetchFn } = renderPage({ status: 200, body: page() });
		send(page([]));

		fireEvent.click(screen.getByRole('button', { name: 'New automation' }));
		expect(document.activeElement).toBe(screen.getByLabelText('Name'));
		fill('Role', GUEST);
		fill(/Step 3: post in/, GENERAL);
		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })));

		const [url, init] = fetchFn.mock.calls[0]!;
		expect(url).toBe(`/api/servers/${GUILD}/automations`);
		const sent = JSON.parse(init!.body as string) as { name: string; spec: { trigger: unknown; steps: unknown[] } };
		expect(sent.name).toBe('Role check-in');
		expect(sent.spec.trigger).toEqual({ kind: 'role_gained', roleId: GUEST });
		expect(sent.spec.steps[1]).toEqual({
			kind: 'check',
			condition: { kind: 'has_roles', roleIds: [GUEST], match: 'any' },
		});
		expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
		expect(document.querySelector('p.visually-hidden')!.textContent).toBe('Created Role check-in.');
	});

	it("says what's missing before sending anything, with focus on the field", async () => {
		const { fetchFn } = renderPage();
		send(page([]));

		fireEvent.click(screen.getByRole('button', { name: 'New automation' }));
		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })));

		expect(screen.getByText('Choose the role.')).toBeTruthy();
		expect(document.activeElement).toBe(screen.getByLabelText('Role'));
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it("names the bot's refusal in words", async () => {
		renderPage({ status: 400, body: { error: 'unusable-channel', channelId: GENERAL } });
		send(page([]));

		fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'welcome' } });
		fireEvent.click(screen.getByRole('button', { name: 'New automation' }));
		fill(/Step 1: post in/, GENERAL);
		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })));

		expect(
			screen.getByText("It posts in #general, where you can't post yourself. Choose another channel."),
		).toBeTruthy();
	});

	it('edits one in place, warning when its new steps end the members part way through', async () => {
		const { fetchFn } = renderPage({ status: 200, body: page() });
		send(page());

		fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Guest check-in');
		expect(screen.queryByText(/ends the 2 members part way through it/)).toBeNull();

		fill(/Step 1: wait/, '14');
		expect(
			screen.getByText(/Saving these changes to its trigger or steps ends the 2 members part way through it/),
		).toBeTruthy();
		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));

		expect(fetchFn.mock.calls[0]![0]).toBe(`/api/servers/${GUILD}/automations/7`);
		expect(document.querySelector('p.visually-hidden')!.textContent).toBe('Saved Guest check-in.');
	});

	it('goes back to its Edit button on Cancel, nothing sent', () => {
		const { fetchFn } = renderPage();
		send(page());

		fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }));
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it("offers no Edit for one with a post they can't see", () => {
		renderPage();
		send(
			page([automation({ editable: false, spec: { ...automation().spec, steps: [{ kind: 'post', hidden: true }] } })]),
		);

		expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
	});
});

describe('the editor, from the review', () => {
	it("moves a step, announcing it, with focus on the moved step's button", () => {
		renderPage();
		send(page());

		fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		const down = screen.getByRole('button', { name: 'Move step 1 down' });
		down.focus();
		fireEvent.click(down);

		expect((screen.getByLabelText(/Step 2: wait/) as HTMLInputElement).value).toBe('30');
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move step 2 down' }));
		expect(screen.getByText('Step 1 moved down, to step 2.')).toBeTruthy();
	});

	it('moves focus on when the last step is removed, to the next control there', () => {
		renderPage();
		send(page());

		fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		fireEvent.click(screen.getByRole('button', { name: 'Remove step 3' }));

		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove step 2' }));
		expect(screen.getByText('Step 3 removed.')).toBeTruthy();
	});

	it("focuses a refusal that names no field the form shows, once it's on the page", async () => {
		renderPage({ status: 409, body: { error: 'limit' } });
		send(page([]));

		fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'welcome' } });
		fireEvent.click(screen.getByRole('button', { name: 'New automation' }));
		fireEvent.change(screen.getByLabelText(/Step 1: post in/), { target: { value: GENERAL } });
		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })));

		const notice = screen.getByText(/automations already\. Delete one first\./).closest('section');
		expect(document.activeElement).toBe(notice);
	});

	it('closes the form, and says so, when the automation being changed is deleted meanwhile', () => {
		renderPage();
		send(page());

		fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		send(page([]));

		expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
		expect(screen.getByText(/Guest check-in was deleted while you were changing it/)).toBeTruthy();
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'New automation' }).disabled).toBe(false);
		expect(document.activeElement).toBe(screen.getByText(/^Live:/));
	});

	it("doesn't show a save's answer over a newer page the stream brought meanwhile", async () => {
		let release!: () => void;
		const hold = new Promise<void>((resolve) => {
			release = resolve;
		});
		renderPage({ status: 200, body: page([automation({ name: 'From the answer' })]) }, hold);
		send(page());

		fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		send(page([automation({ name: 'From the stream' })]));
		await act(async () => release());

		expect(screen.getByRole('heading', { name: 'From the stream' })).toBeTruthy();
		expect(screen.queryByRole('heading', { name: 'From the answer' })).toBeNull();
	});

	it('clears a role the server no longer has when the form opens, and says to choose again', () => {
		renderPage();
		send({ ...page(), roles: [] });

		fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

		expect(screen.getByText(/A role or channel it named is gone/)).toBeTruthy();
		expect((screen.getByLabelText('Role') as HTMLSelectElement).value).toBe('');
	});
});

describe('the editor, role steps', () => {
	const ABOVE = '444444444444444444';
	const withRoles = (changes: Partial<PageData> = {}): PageData => ({
		...page([]),
		roles: [
			{ id: ABOVE, name: 'Above', canGive: false, botCanGive: false },
			{ id: GUEST, name: 'Guest', canGive: true, botCanGive: true },
		],
		...changes,
	});

	it('creates a join role from its template, offering only roles the admin can give', async () => {
		const { fetchFn } = renderPage({ status: 200, body: withRoles() });
		send(withRoles());

		fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'join-role' } });
		fireEvent.click(screen.getByRole('button', { name: 'New automation' }));
		const step = screen.getByRole('group', { name: 'Step 1: give these roles' });
		expect((within(step).getByLabelText(/Above/) as HTMLInputElement).disabled).toBe(true);
		expect(within(step).getByText(/you can't give this one in Discord/)).toBeTruthy();
		// A join has no role of its own for the bot's changes to start it with.
		expect(screen.queryByLabelText("This bot's own changes can start it")).toBeNull();
		fireEvent.click(within(step).getByLabelText('Guest'));
		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })));

		const sent = JSON.parse(fetchFn.mock.calls[0]![1]!.body as string) as { name: string; spec: unknown };
		expect(sent).toEqual({
			name: 'Join role',
			spec: {
				version: 1,
				trigger: { kind: 'member_joined' },
				conditions: [{ kind: 'is_bot', value: false }],
				steps: [{ kind: 'add_roles', roleIds: [GUEST] }],
				botChangesTrigger: false,
			},
		});
	});

	it("warns beside a role step when the bot lacks Manage Roles, and sends the bot's-changes box", async () => {
		const { fetchFn } = renderPage({ status: 200, body: withRoles() });
		send(withRoles({ botManagesRoles: false }));

		fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'blank' } });
		fireEvent.click(screen.getByRole('button', { name: 'New automation' }));
		fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Swap' } });
		fireEvent.change(screen.getByLabelText('What happens'), { target: { value: 'role_lost' } });
		fireEvent.change(screen.getByLabelText('Role'), { target: { value: GUEST } });
		fireEvent.click(screen.getByLabelText("This bot's own changes can start it"));
		fireEvent.click(screen.getByRole('button', { name: 'Add roles to take' }));
		fireEvent.click(within(screen.getByRole('group', { name: 'Step 1: take these roles' })).getByLabelText('Guest'));

		expect(screen.getByText(/The bot needs the Manage Roles permission to give or take roles\./)).toBeTruthy();
		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })));

		const sent = JSON.parse(fetchFn.mock.calls[0]![1]!.body as string) as { spec: Record<string, unknown> };
		expect(sent.spec['botChangesTrigger']).toBe(true);
		expect(sent.spec['steps']).toEqual([{ kind: 'remove_roles', roleIds: [GUEST] }]);
	});

	it('says a loop in words, naming the automations in it', async () => {
		renderPage({ status: 400, body: { error: 'loop', names: ['Take it', 'Join role'] } });
		send(withRoles());

		fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'join-role' } });
		fireEvent.click(screen.getByRole('button', { name: 'New automation' }));
		fireEvent.click(within(screen.getByRole('group', { name: 'Step 1: give these roles' })).getByLabelText('Guest'));
		await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })));

		expect(
			screen.getByText(/Its roles could start “Take it”, then “Join role”, and back again, forever\./),
		).toBeTruthy();
	});

	it("shows, on a saved one, whether the bot's changes start it and why the bot can't give its roles", () => {
		renderPage();
		const spec: AutomationSummary['spec'] = {
			version: 1,
			trigger: { kind: 'role_gained', roleId: GUEST },
			conditions: [],
			steps: [{ kind: 'add_roles', roleIds: [ABOVE] }],
			botChangesTrigger: true,
		};
		send(withRoles({ automations: [automation({ spec })] }));

		expect(screen.getByText('Roles this bot gives or takes start it too.')).toBeTruthy();
		expect(
			screen.getByText("The bot can't give or take @Above: in Server Settings → Roles, drag the bot's role above it."),
		).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
	});
});
