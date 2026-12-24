import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrialMembersSection } from '../src/TrialMembersSection.tsx';
import type { TrialMember, TrialMembers } from '../src/trialMembers.ts';
import { FakeEventSource } from './fakeEventSource.ts';

const GUILD = '123456789012345678';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 22, 12);

const member = (name: string, rest: Partial<TrialMember> = {}): TrialMember => ({
	id: name.length,
	name,
	note: '',
	addedBy: 'Mo',
	addedByLeft: false,
	addedAt: NOW - 10 * DAY,
	dueAt: NOW + 3 * DAY,
	followedUp: false,
	...rest,
});

const list = (members: TrialMember[]): TrialMembers => ({
	members,
	maxOpen: 100,
	now: NOW,
	followUpDays: 30,
	minDays: 1,
	maxDays: 365,
	maxNameLength: 50,
	maxNoteLength: 300,
});

// The bot's answers to the add form's posts, in order.
function bot(...answers: { status: number; body: unknown }[]) {
	return vi.fn((_url: string, init?: RequestInit) => {
		if (init?.method !== 'POST') throw new Error('the form only posts');
		const answer = answers.shift();
		if (!answer) throw new Error('no answer left');
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
}

function renderSection(fetchFn?: ReturnType<typeof bot>) {
	render(
		<TrialMembersSection
			guildId={GUILD}
			fetchFn={fetchFn as unknown as typeof fetch | undefined}
			EventSourceImpl={FakeEventSource as unknown as typeof EventSource}
		/>,
	);
}

const stream = () => FakeEventSource.opened.at(-1)!;
const send = (data: unknown) => act(() => stream().send('page', data));
const rows = () => screen.getAllByRole('row').slice(1);
const cells = (row: HTMLElement) =>
	within(row)
		.getAllByRole('cell')
		.map((cell) => cell.textContent);

beforeEach(() => {
	FakeEventSource.opened = [];
});

afterEach(() => {
	cleanup();
});

describe('trial members on the FFXIV page', () => {
	it("opens the list's stream and says it is loading until the first list comes", () => {
		renderSection();

		expect(stream().url).toBe(`/api/servers/${GUILD}/ffxiv/trial-members/events`);
		expect(screen.getByText('Loading the trial members…')).toBeTruthy();
	});

	it('lists each open trial member: when the follow-up is, who added them and when, and the note', async () => {
		renderSection();
		await send(
			list([
				member('Posted', { dueAt: Date.UTC(2026, 11, 20, 12), followedUp: true }),
				member('Late', { dueAt: Date.UTC(2026, 11, 21, 12), addedBy: null, addedByLeft: true }),
				member('Alex', { note: 'invited by Sam', addedBy: null }),
			]),
		);

		expect(screen.getByText('3 of 100 open, the soonest follow-up first.', { exact: false })).toBeTruthy();
		expect(rows().map((row) => within(row).getByRole('rowheader').textContent)).toEqual(['Posted', 'Late', 'Alex']);
		const added = new Date(NOW - 10 * DAY).toLocaleDateString(undefined, { dateStyle: 'medium' });
		const on = (day: number) =>
			new Date(Date.UTC(2026, 11, day, 12)).toLocaleDateString(undefined, { dateStyle: 'medium' });
		expect(cells(rows()[0]!)).toEqual([`Followed up, waiting since ${on(20)}`, `${added} by Mo`, '', 'Manage Posted']);
		expect(cells(rows()[1]!)).toEqual([
			`Overdue since ${on(21)}`,
			`${added} by someone who has left the server`,
			'',
			'Manage Late',
		]);
		expect(cells(rows()[2]!)).toEqual(['In 3 days', added, 'invited by Sam', 'Manage Alex']);
	});

	it('follows the stream: a member added with /recruit shows without a reload', async () => {
		renderSection();
		await send(list([]));
		expect(screen.getByText('No open trial members.', { exact: false })).toBeTruthy();

		await send(list([member('Alex')]));

		expect(rows()).toHaveLength(1);
	});

	it('says when the bot ends the stream for someone no longer a moderator, and stops showing the list', async () => {
		renderSection();
		await send(list([member('Alex')]));

		await act(() => stream().send('end', { reason: 'not-found' }));

		expect(screen.queryByRole('table')).toBeNull();
		expect(screen.getByText("they're for the server's moderators and admins", { exact: false })).toBeTruthy();
	});

	it("says the dashboard was updated, and stops, when the stream sends a list it can't show", async () => {
		renderSection();
		await send(list([member('Alex')]));

		await send({ entries: [] });

		expect(stream().readyState).toBe(FakeEventSource.CLOSED);
		expect(screen.queryByRole('table')).toBeNull();
		expect(
			screen.getByText("This section can't show what the bot sent, so it has stopped updating.", { exact: false }),
		).toBeTruthy();
	});

	describe('adding one, as /recruit add does', () => {
		const field = (name: string) => screen.getByRole('textbox', { name });
		const days = () => screen.getByRole('spinbutton', { name: 'Days until the follow-up' });
		const addButton = () => screen.getByRole('button', { name: 'Add trial member' });

		it("sends the name, note and days, or none for the server's, then shows the list it gets back", async () => {
			const alex = member('Alex', { dueAt: NOW + 30 * DAY });
			const fetchFn = bot(
				{ status: 200, body: { ...list([alex]), added: { name: 'Alex', dueAt: NOW + 30 * DAY } } },
				{ status: 200, body: { ...list([alex, member('Sam')]), added: { name: 'Sam', dueAt: NOW + 3 * DAY } } },
			);
			renderSection(fetchFn);
			await send(list([]));
			expect(days().getAttribute('placeholder')).toBe('30');
			expect(screen.getByText("Leave empty for the server's 30", { exact: false })).toBeTruthy();

			fireEvent.change(field('Name'), { target: { value: 'Alex' } });
			fireEvent.change(field('Note'), { target: { value: 'invited by Sam' } });
			fireEvent.click(addButton());

			await waitFor(() => expect(rows()).toHaveLength(1));
			expect(fetchFn.mock.calls[0]![0]).toBe(`/api/servers/${GUILD}/ffxiv/trial-members`);
			expect(JSON.parse(fetchFn.mock.calls[0]![1]!.body as string)).toEqual({
				name: 'Alex',
				note: 'invited by Sam',
				days: null,
			});
			const on = new Date(NOW + 30 * DAY).toLocaleDateString(undefined, { dateStyle: 'medium' });
			expect(screen.getByText(`Added Alex. Their follow-up is in 30 days, on ${on}.`)).toBeTruthy();
			expect((field('Name') as HTMLInputElement).value).toBe('');

			fireEvent.change(field('Name'), { target: { value: 'Sam' } });
			fireEvent.change(days(), { target: { value: '3' } });
			fireEvent.click(addButton());

			await waitFor(() => expect(rows()).toHaveLength(2));
			expect(JSON.parse(fetchFn.mock.calls[1]![1]!.body as string)).toEqual({ name: 'Sam', note: '', days: 3 });
		});

		it('keeps Add off without a name or with days out of range', async () => {
			renderSection(bot());
			await send(list([]));
			expect((addButton() as HTMLButtonElement).disabled).toBe(true);

			fireEvent.change(field('Name'), { target: { value: '   ' } });
			expect((addButton() as HTMLButtonElement).disabled).toBe(true);

			fireEvent.change(field('Name'), { target: { value: 'Alex' } });
			expect((addButton() as HTMLButtonElement).disabled).toBe(false);

			for (const value of ['0', '366', '1.5']) {
				fireEvent.change(days(), { target: { value } });
				expect((addButton() as HTMLButtonElement).disabled).toBe(true);
			}
		});

		it('says why the bot refused, keeping what was typed', async () => {
			renderSection(bot({ status: 409, body: { error: 'name-taken' } }, { status: 409, body: { error: 'full' } }));
			await send(list([member('Alex')]));

			fireEvent.change(field('Name'), { target: { value: 'alex' } });
			fireEvent.click(addButton());
			expect(await screen.findByText('already on the list', { exact: false })).toBeTruthy();
			expect((field('Name') as HTMLInputElement).value).toBe('alex');

			fireEvent.click(addButton());
			expect(await screen.findByText('the most open trial members it may have, 100', { exact: false })).toBeTruthy();
		});

		it('turns Add off and says so once the list is full', async () => {
			renderSection(bot());
			await send({ ...list([member('Alex')]), maxOpen: 1 });

			fireEvent.change(field('Name'), { target: { value: 'Sam' } });

			expect((addButton() as HTMLButtonElement).disabled).toBe(true);
			expect(screen.getByText('The list is full, 1 open.', { exact: false })).toBeTruthy();
		});
	});

	describe("a row's actions, as /recruit edit, snooze, resolve and remove do", () => {
		const panel = (name: string) => within(screen.getByRole('region', { name }));
		const manage = (name: string) => screen.getByRole('button', { name: `Manage ${name}` });
		const changed = (members: TrialMember[], name: string, dueAt: number) => ({
			status: 200,
			body: { ...list(members), changed: { name, dueAt } },
		});
		const sent = (fetchFn: ReturnType<typeof bot>, call = 0) => ({
			url: fetchFn.mock.calls[call]![0],
			body: JSON.parse(fetchFn.mock.calls[call]![1]!.body as string) as unknown,
		});
		const on = (at: number) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
		const alex = member('Alex', { id: 7, note: 'invited by Sam' });

		it("opens one's actions, their name and note to edit, and edits them by id", async () => {
			const renamed = member('Alex Le', { id: 7, note: 'met in Limsa' });
			const fetchFn = bot(changed([renamed], 'Alex Le', alex.dueAt));
			renderSection(fetchFn);
			await send(list([alex]));

			fireEvent.click(manage('Alex'));

			expect(manage('Alex').getAttribute('aria-expanded')).toBe('true');
			expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Alex', level: 3 }));
			const actions = panel('Alex');
			const save = actions.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
			expect((actions.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Alex');
			expect((actions.getByRole('textbox', { name: 'Note' }) as HTMLInputElement).value).toBe('invited by Sam');
			expect(save.disabled).toBe(true);

			fireEvent.change(actions.getByRole('textbox', { name: 'Name' }), { target: { value: 'Alex Le' } });
			fireEvent.change(actions.getByRole('textbox', { name: 'Note' }), { target: { value: 'met in Limsa' } });
			fireEvent.click(save);

			expect(await actions.findByText("Saved Alex Le's entry.")).toBeTruthy();
			expect(sent(fetchFn)).toEqual({
				url: `/api/servers/${GUILD}/ffxiv/trial-members/7`,
				body: { name: 'Alex Le', note: 'met in Limsa' },
			});
			expect(within(rows()[0]!).getByRole('rowheader').textContent).toBe('Alex Le');
		});

		it('sends days after they were added, and says when the follow-up now comes', async () => {
			const fetchFn = bot(changed([alex], 'Alex', NOW + 2 * DAY));
			renderSection(fetchFn);
			await send(list([alex]));
			fireEvent.click(manage('Alex'));
			const actions = panel('Alex');

			fireEvent.change(actions.getByRole('spinbutton', { name: 'Days after they were added' }), {
				target: { value: '12' },
			});
			fireEvent.click(actions.getByRole('button', { name: 'Save changes' }));

			expect(
				await actions.findByText(`Saved Alex's entry. Their follow-up is in 2 days, on ${on(NOW + 2 * DAY)}.`),
			).toBeTruthy();
			expect(sent(fetchFn).body).toEqual({ days: 12 });
		});

		it('sends only what was typed over, so a rename made elsewhere while the panel is open stands', async () => {
			const renamed = member('Alex Le', { id: 7, note: 'met in Limsa' });
			const fetchFn = bot(changed([renamed], 'Alex Le', NOW + 2 * DAY));
			renderSection(fetchFn);
			await send(list([alex]));
			fireEvent.click(manage('Alex'));
			const actions = panel('Alex');
			const save = actions.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;

			await send(list([renamed]));
			expect(save.disabled).toBe(true);
			fireEvent.change(actions.getByRole('spinbutton', { name: 'Days after they were added' }), {
				target: { value: '12' },
			});
			fireEvent.click(save);

			await actions.findByText("Saved Alex Le's entry.", { exact: false });
			expect(sent(fetchFn).body).toEqual({ days: 12 });
		});

		it('snoozes for days from now', async () => {
			const fetchFn = bot(changed([alex], 'Alex', NOW + 7 * DAY));
			renderSection(fetchFn);
			await send(list([alex]));
			fireEvent.click(manage('Alex'));
			const actions = panel('Alex');
			const snooze = actions.getByRole('button', { name: 'Snooze' }) as HTMLButtonElement;
			expect(snooze.disabled).toBe(true);

			fireEvent.change(actions.getByRole('spinbutton', { name: 'Follow up again in, days' }), {
				target: { value: '7' },
			});
			fireEvent.click(snooze);

			expect(
				await actions.findByText(`Snoozed Alex. Their follow-up is in 7 days, on ${on(NOW + 7 * DAY)}.`),
			).toBeTruthy();
			expect(sent(fetchFn)).toEqual({ url: `/api/servers/${GUILD}/ffxiv/trial-members/7/snooze`, body: { days: 7 } });
		});

		it('resolves one, closing the panel and saying so where focus goes', async () => {
			const fetchFn = bot(changed([], 'Alex', alex.dueAt));
			renderSection(fetchFn);
			await send(list([alex]));
			fireEvent.click(manage('Alex'));

			fireEvent.click(panel('Alex').getByRole('button', { name: 'Promoted to full member' }));

			const said = await screen.findByText("Alex was promoted; they're off the list.");
			// The page focuses it in an effect after it mounts, which a find can beat.
			await waitFor(() => expect(document.activeElement).toBe(said));
			expect(screen.queryByRole('region', { name: 'Alex' })).toBeNull();
			expect(sent(fetchFn)).toEqual({
				url: `/api/servers/${GUILD}/ffxiv/trial-members/7/resolve`,
				body: { outcome: 'promoted' },
			});
		});

		it('asks before removing one, and Cancel takes the question back', async () => {
			const fetchFn = bot(changed([], 'Alex', alex.dueAt));
			renderSection(fetchFn);
			await send(list([alex]));
			fireEvent.click(manage('Alex'));
			const actions = panel('Alex');

			fireEvent.click(actions.getByRole('button', { name: 'Remove…' }));
			expect(actions.getByText('Remove Alex?', { exact: false })).toBeTruthy();
			expect(document.activeElement).toBe(actions.getByRole('button', { name: 'Remove' }));
			fireEvent.click(actions.getByRole('button', { name: 'Cancel' }));
			expect(document.activeElement).toBe(actions.getByRole('button', { name: 'Remove…' }));
			expect(fetchFn).not.toHaveBeenCalled();

			fireEvent.click(actions.getByRole('button', { name: 'Remove…' }));
			fireEvent.click(actions.getByRole('button', { name: 'Remove' }));

			expect(await screen.findByText('Removed Alex.')).toBeTruthy();
			expect(sent(fetchFn)).toEqual({ url: `/api/servers/${GUILD}/ffxiv/trial-members/7/remove`, body: {} });
		});

		it('says why the bot refused, keeping the panel open', async () => {
			renderSection(bot({ status: 409, body: { error: 'name-taken' } }, { status: 409, body: { error: 'gone' } }));
			await send(list([alex, member('Sam')]));
			fireEvent.click(manage('Alex'));
			const actions = panel('Alex');

			fireEvent.change(actions.getByRole('textbox', { name: 'Name' }), { target: { value: 'sam' } });
			fireEvent.click(actions.getByRole('button', { name: 'Save changes' }));
			expect(await actions.findByText('Another trial member on the list has that name.')).toBeTruthy();

			fireEvent.click(actions.getByRole('button', { name: 'Left the FC' }));
			expect(await actions.findByText('Alex is no longer on the list', { exact: false })).toBeTruthy();
		});

		it('says so when the stream takes them off the list, and Close returns focus to a Manage button', async () => {
			renderSection(bot());
			await send(list([alex, member('Sam')]));
			fireEvent.click(manage('Sam'));
			fireEvent.click(panel('Sam').getByRole('button', { name: 'Close' }));
			expect(document.activeElement).toBe(manage('Sam'));

			fireEvent.click(manage('Alex'));
			await send(list([member('Sam')]));

			const actions = panel('Alex');
			expect(actions.getByText('Alex is no longer on the list', { exact: false })).toBeTruthy();
			expect(actions.queryByRole('button', { name: 'Save changes' })).toBeNull();
			fireEvent.click(actions.getByRole('button', { name: 'Close' }));
			expect(document.activeElement).toBe(screen.getByText('Alex is no longer on the list.'));
		});
	});
});
