import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

const list = (members: TrialMember[]): TrialMembers => ({ members, maxOpen: 100, now: NOW });

function renderSection() {
	render(<TrialMembersSection guildId={GUILD} EventSourceImpl={FakeEventSource as unknown as typeof EventSource} />);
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
		expect(cells(rows()[0]!)).toEqual([`Posted ${on(20)}, waiting for an outcome`, `${added} by Mo`, '']);
		expect(cells(rows()[1]!)).toEqual([`Overdue since ${on(21)}`, `${added} by someone who has left the server`, '']);
		expect(cells(rows()[2]!)).toEqual(['In 3 days', added, 'invited by Sam']);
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
});
