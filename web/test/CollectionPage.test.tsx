import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollectionPage } from '../src/CollectionPage.tsx';
import type { CollectionPage as PageData, PageMember, ViewerPage } from '../src/collections.ts';
import { MAX_PINS, pinsKey } from '../src/columns.ts';
import { SUMMARY_ROWS } from '../src/MemberSummary.tsx';
import { BATCH_AFTER_MS } from '../src/ticks.ts';
import { FakeEventSource } from './fakeEventSource.ts';
import { LEAVE_QUESTION, navigate } from '../src/navigation.ts';

const GUILD = '123456789012345678';

/** A member's ticks as the bot sends them, by item place (encodeTicks in the bot). */
function bits(...places: number[]): string {
	const bytes = new Uint8Array(1);
	for (const place of places) bytes[place >> 3]! |= 1 << (place & 7);
	return btoa(String.fromCharCode(...bytes));
}

// Kirin, Ixion (Trials), Fox (Hunts). Bea (the viewer) has Kirin, Alex
// everything, and one who left Fox.
function viewerPage(you: number | null = 0, changes: Partial<PageData> = {}): ViewerPage {
	return {
		you,
		canModerate: false,
		page: {
			collection: { id: 7, name: 'FF14 Mounts' },
			categories: ['Trials', 'Hunts'],
			items: [
				{ id: 11, name: 'Kirin', category: 'Trials' },
				{ id: 12, name: 'Ixion', category: 'Trials' },
				{ id: 13, name: 'Fox', category: 'Hunts' },
			],
			members: [
				{ name: 'Bea', obtained: bits(0) },
				{ name: 'Alex', obtained: bits(0, 1, 2) },
				{ name: null, obtained: bits(2) },
			],
			...changes,
		},
	};
}

/** More members than get a column each, the most complete last. */
function crowd(count: number): PageMember[] {
	return Array.from({ length: count }, (_, i) => ({
		name: `Member ${i}`,
		obtained: i === count - 1 ? bits(0, 1, 2) : bits(),
	}));
}

function memoryStorage(): Storage {
	const values = new Map<string, string>();
	return {
		getItem: (key) => values.get(key) ?? null,
		setItem: (key, value) => void values.set(key, value),
		removeItem: (key) => void values.delete(key),
		clear: () => values.clear(),
		key: () => null,
		get length() {
			return values.size;
		},
	};
}

type Answer = { status: number; body: unknown };

function renderPage({
	entries = { status: 200, body: { changed: 1, skipped: 0 } },
	join = { status: 200, body: { joined: true } },
	remove = { status: 200, body: { entries: 3, notice: 'sent' } },
	storage = memoryStorage(),
	hold,
}: { entries?: Answer; join?: Answer; remove?: Answer; storage?: Storage; hold?: Promise<unknown> } = {}) {
	const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
		const answer = url.endsWith('/join') ? join : url.endsWith('/members/remove') ? remove : entries;
		// Held back, as an answer that waits on Discord, until the test lets it go.
		if (hold && !url.endsWith('/join')) await hold;
		return new Response(JSON.stringify(answer.body), { status: answer.status });
	});
	render(
		<CollectionPage
			guildId={GUILD}
			collectionId={7}
			fetchFn={fetchFn as unknown as typeof fetch}
			EventSourceImpl={FakeEventSource as unknown as typeof EventSource}
			storage={storage}
		/>,
	);
	return { fetchFn, storage };
}

const stream = () => FakeEventSource.opened.at(-1)!;
const send = (data: ViewerPage) => act(() => stream().send('page', data));
const posted = (fetchFn: ReturnType<typeof vi.fn>) =>
	fetchFn.mock.calls.map(([url, init]) => [
		url,
		JSON.parse(((init as RequestInit).body as string | undefined) ?? 'null'),
	]);

const summaryRows = () =>
	within(screen.getByRole('region', { name: /Members/ }))
		.getAllByRole('row')
		.slice(1)
		.map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent));
const gridHeader = () =>
	[...screen.getByRole('region', { name: /Items/ }).querySelectorAll('thead th')].map((cell) => cell.textContent);
const gridRows = () =>
	[...screen.getByRole('region', { name: /Items/ }).querySelectorAll('tbody tr')].map((row) =>
		[...row.querySelectorAll('th, td')].map((cell) =>
			cell.querySelector('input') ? (cell.querySelector('input')!.checked ? '[x]' : '[ ]') : cell.textContent,
		),
	);
const own = (item: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `${item}: you have it` });

beforeEach(() => {
	FakeEventSource.opened = [];
	vi.useFakeTimers();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('a collection page', () => {
	it("opens the collection's stream and loads until its first data", () => {
		renderPage();

		expect(stream().url).toBe(`/api/servers/${GUILD}/collections/7/events`);
		expect(screen.getByText('Loading the collection…')).toBeTruthy();
	});

	it(`shows every member most complete first, and at ${MAX_PINS} or fewer, everyone's column in the grid`, () => {
		renderPage();
		send(viewerPage());

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('FF14 Mounts');
		expect(screen.getByText('Live: changes show here as they happen.')).toBeTruthy();
		expect(summaryRows()).toEqual([
			['Alex', '3 / 3', '100%'],
			['Bea (you)', '1 / 3', '33%'],
			['Unknown member 3', '1 / 3', '33%'],
		]);
		expect(screen.queryByRole('button', { name: /^Pin / })).toBeNull();
		expect(gridHeader()).toEqual(['Item', 'You', 'Alex', 'Unknown member 3', 'Still need it']);
		expect(gridRows()).toEqual([
			['Trials'],
			['Kirin', '[x]', '✓', 'missing', '1'],
			['Ixion', '[ ]', '✓', 'missing', '2'],
			['Hunts'],
			['Fox', '[ ]', '✓', '✓', '1'],
		]);
	});

	it('shows a tick at once, saves the run of them in one batch, and counts it', async () => {
		const { fetchFn } = renderPage();
		send(viewerPage());

		fireEvent.click(own('Ixion'));
		fireEvent.click(own('Kirin'));
		expect(own('Ixion').checked).toBe(true);
		expect(own('Kirin').checked).toBe(false);
		expect(summaryRows()[1]).toEqual(['Bea (you)', '1 / 3', '33%']);
		expect(fetchFn).not.toHaveBeenCalled();

		await act(() => vi.advanceTimersByTimeAsync(BATCH_AFTER_MS));

		expect(posted(fetchFn)).toEqual([
			[`/api/servers/${GUILD}/collections/7/entries`, { obtained: [12], missing: [11] }],
		]);
	});

	describe('a member who has not joined', () => {
		it('sees the page read-only, and joins with the button, the stream unlocking their column', async () => {
			const { fetchFn } = renderPage();
			send(viewerPage(null, { members: viewerPage().page.members.slice(1) }));
			expect(screen.getByText(/You haven't joined this collection/)).toBeTruthy();
			expect(own('Fox').disabled).toBe(true);

			fireEvent.click(screen.getByRole('button', { name: 'Join this collection' }));
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(posted(fetchFn)).toEqual([[`/api/servers/${GUILD}/collections/7/join`, null]]);
			expect(fetchFn.mock.calls[0]![1]).toMatchObject({ method: 'POST' });
			expect(screen.getByText('Joined. Your column unlocks in a moment.')).toBeTruthy();

			send(viewerPage(2, { members: [...viewerPage().page.members.slice(1), { name: 'Bea', obtained: bits() }] }));

			expect(screen.queryByText(/You haven't joined/)).toBeNull();
			expect(own('Fox').disabled).toBe(false);
		});

		it('is told why joining failed', async () => {
			renderPage({ join: { status: 403, body: { error: 'timed-out' } } });
			send(viewerPage(null));

			fireEvent.click(screen.getByRole('button', { name: 'Join this collection' }));
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(screen.getByText(/You're in timeout/)).toBeTruthy();
			expect(screen.getByRole('button', { name: 'Join this collection' })).toBeTruthy();
		});
	});

	it('undoes a batch the bot refused and says why, and stops ticks for a member in timeout', async () => {
		renderPage({ entries: { status: 403, body: { error: 'timed-out' } } });
		send(viewerPage());

		fireEvent.click(own('Ixion'));
		await act(() => vi.advanceTimersByTimeAsync(BATCH_AFTER_MS));

		expect(own('Ixion').checked).toBe(false);
		expect(own('Ixion').disabled).toBe(true);
		expect(screen.getByText(/wasn't saved and has been undone. You're in timeout/)).toBeTruthy();
	});

	it('undoes a batch from a member taken out meanwhile, and offers to join again once the data says so', async () => {
		renderPage({ entries: { status: 403, body: { error: 'not-joined' } } });
		send(viewerPage());

		fireEvent.click(own('Ixion'));
		await act(() => vi.advanceTimersByTimeAsync(BATCH_AFTER_MS));
		expect(screen.getByText(/You're not in this collection/)).toBeTruthy();
		send(viewerPage(null, { members: viewerPage().page.members.slice(1) }));

		expect(own('Ixion').checked).toBe(false);
		expect(screen.getByRole('button', { name: 'Join this collection' })).toBeTruthy();
	});

	it('saves the ticks waiting for their batch at once when the page is hidden', async () => {
		const { fetchFn } = renderPage();
		send(viewerPage());
		fireEvent.click(own('Ixion'));

		Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
		act(() => {
			document.dispatchEvent(new Event('visibilitychange'));
		});
		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

		expect(posted(fetchFn)).toEqual([[expect.any(String), { obtained: [12], missing: [] }]]);
		await act(() => vi.advanceTimersByTimeAsync(0));
	});

	describe(`past ${MAX_PINS} members`, () => {
		it('shows only the columns pinned from the summary, kept in the browser by name', () => {
			const { storage } = renderPage();
			send(viewerPage(null, { members: crowd(MAX_PINS + 1) }));
			expect(gridHeader()).toEqual(['Item', 'You', 'Still need it']);

			fireEvent.click(screen.getByRole('button', { name: 'Pin Member 3' }));
			fireEvent.click(screen.getByRole('button', { name: 'Pin Member 1' }));
			expect(gridHeader()).toEqual(['Item', 'You', 'Member 3', 'Member 1', 'Still need it']);
			fireEvent.click(screen.getByRole('button', { name: 'Unpin Member 3' }));

			expect(gridHeader()).toEqual(['Item', 'You', 'Member 1', 'Still need it']);
			expect(JSON.parse(storage.getItem(pinsKey(GUILD, 7))!)).toEqual(['Member 1']);
		});

		it(`pins at most ${MAX_PINS}`, () => {
			const storage = memoryStorage();
			storage.setItem(pinsKey(GUILD, 7), JSON.stringify(crowd(MAX_PINS).map((member) => member.name)));
			renderPage({ storage });
			send(viewerPage(null, { members: crowd(MAX_PINS + 2) }));

			expect(gridHeader()).toHaveLength(MAX_PINS + 3);
			expect((screen.getByRole('button', { name: `Pin Member ${MAX_PINS + 1}` }) as HTMLButtonElement).disabled).toBe(
				true,
			);
		});

		it('restores the columns pinned before', () => {
			const storage = memoryStorage();
			storage.setItem(pinsKey(GUILD, 7), JSON.stringify(['Member 2']));
			renderPage({ storage });
			send(viewerPage(null, { members: crowd(MAX_PINS + 1) }));

			expect(gridHeader()).toEqual(['Item', 'You', 'Member 2', 'Still need it']);
		});
	});

	it(`shows the ${SUMMARY_ROWS} most complete, more on asking, and finds anyone by name`, () => {
		renderPage();
		send(viewerPage(null, { members: crowd(SUMMARY_ROWS + 10) }));

		expect(summaryRows()).toHaveLength(SUMMARY_ROWS);
		expect(summaryRows()[0]![0]).toBe(`Member ${SUMMARY_ROWS + 9}`);
		fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
		expect(summaryRows()).toHaveLength(SUMMARY_ROWS + 10);
		expect(screen.queryByRole('button', { name: /more$/ })).toBeNull();

		fireEvent.change(screen.getByRole('searchbox', { name: 'Find a member' }), { target: { value: 'member 42' } });
		expect(summaryRows().map((row) => row[0])).toEqual(['Member 42']);
	});

	it('shows usernames to a viewer the bot sends them to, with a button copying each', async () => {
		const writeText = vi.fn(() => Promise.resolve());
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		renderPage();
		const members = viewerPage().page.members.map((member, i) =>
			i < 2 ? { ...member, username: `handle-${i}` } : member,
		);
		send(viewerPage(0, { members }));

		expect(summaryRows()[0]).toEqual(['Alex', 'handle-1 Copy', '3 / 3', '100%']);
		expect(summaryRows()[2]).toEqual(['Unknown member 3', '', '1 / 3', '33%']);
		fireEvent.click(screen.getByRole('button', { name: "Copy Alex's username" }));
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(writeText).toHaveBeenCalledWith('handle-1');
		expect(screen.getByRole('button', { name: "Copy Alex's username" }).textContent).toBe('Copied');
	});

	it("links the collection's catalog for an admin only (B8e)", () => {
		renderPage();
		send(viewerPage());
		expect(screen.queryByRole('link', { name: 'Edit the catalog' })).toBeNull();

		send({ ...viewerPage(), canAdmin: true });
		expect(screen.getByRole('link', { name: 'Edit the catalog' }).getAttribute('href')).toBe(
			`/app/servers/${GUILD}/collections/7/catalog`,
		);
	});

	it('shows no username column to anyone else', () => {
		renderPage();
		send(viewerPage());

		expect(screen.queryByRole('columnheader', { name: 'Username' })).toBeNull();
	});

	it('filters the grid by category, what the viewer is missing, and name', () => {
		renderPage();
		send(viewerPage());
		const names = () =>
			gridRows()
				.filter((row) => row.length > 1)
				.map((row) => row[0]);

		fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'Trials' } });
		expect(names()).toEqual(['Kirin', 'Ixion']);
		fireEvent.click(screen.getByRole('checkbox', { name: "Only what I'm missing" }));
		expect(names()).toEqual(['Ixion']);
		fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: '' } });
		fireEvent.change(screen.getByRole('searchbox', { name: 'Find an item' }), { target: { value: 'FO' } });
		expect(names()).toEqual(['Fox']);
		fireEvent.change(screen.getByRole('searchbox', { name: 'Find an item' }), { target: { value: 'Kirin' } });
		expect(screen.getByText('No item matches.')).toBeTruthy();
	});

	it('shows new data as it comes, and stops ticks once the stream ends', () => {
		renderPage();
		send(viewerPage());
		send(viewerPage(0, { members: [{ name: 'Bea', obtained: bits(0, 1) }] }));
		expect(own('Ixion').checked).toBe(true);

		act(() => stream().send('end', { reason: 'not-found' }));

		expect(screen.getByText(/isn't there any more/)).toBeTruthy();
		expect(own('Ixion').disabled).toBe(true);
	});

	it('says when it is signed out before any data', () => {
		renderPage();

		act(() => stream().send('end', { reason: 'signed-out' }));

		expect(screen.getByText(/You're signed out/)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Go to your servers' })).toBeTruthy();
	});

	it("offers a reload, not a way home, when it stops before any data on data it can't show", () => {
		renderPage();

		act(() => stream().send('page', { page: null }));

		expect(screen.getByText(/can't show what the bot sent/)).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
		expect(screen.queryByRole('link', { name: 'Go to your servers' })).toBeNull();
	});
});

// Decision 0024: a moderator edits another member's column, saved together.
describe('a moderator', () => {
	const moderatorPage = (members = viewerPage().page.members, joinedAt = [10, 20, 30], you: number | null = 0) => ({
		...viewerPage(you, { members }),
		canModerate: true,
		joinedAt,
	});
	const theirs = (item: string, member = 'Alex') =>
		screen.getByRole<HTMLInputElement>('checkbox', { name: new RegExp(`^${item}: ${member} has it`) });
	const editBar = () => screen.getByRole('region', { name: 'Editing a member' });
	const saved = { status: 200, body: { changed: 2, skipped: 0, told: true } };

	it("gets Edit beside every other member, in the summary and the grid's columns; a plain member none", () => {
		renderPage();
		send(viewerPage());
		expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull();

		send(moderatorPage());

		expect(screen.getAllByRole('button', { name: "Edit Alex's entries" })).toHaveLength(2);
		expect(screen.getAllByRole('button', { name: "Edit Unknown member 3's entries" })).toHaveLength(2);
		expect(screen.queryByRole('button', { name: "Edit Bea's entries" })).toBeNull();
	});

	it('marks changes as not saved, then saves them in one request naming the member by place and joining time', async () => {
		const { fetchFn } = renderPage({ entries: saved });
		send(moderatorPage());

		fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
		expect(theirs('Kirin').checked).toBe(true);
		fireEvent.click(theirs('Kirin'));
		fireEvent.click(theirs('Ixion'));

		expect(theirs('Kirin').checked).toBe(false);
		expect(screen.getByRole('checkbox', { name: 'Kirin: Alex has it, not saved' })).toBeTruthy();
		expect(within(editBar()).getByText(/2 changes not saved yet/)).toBeTruthy();
		expect(fetchFn).not.toHaveBeenCalled();

		fireEvent.click(within(editBar()).getByRole('button', { name: 'Save' }));
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(posted(fetchFn)).toEqual([
			[
				`/api/servers/${GUILD}/collections/7/members/entries`,
				{ member: { place: 1, joinedAt: 20 }, obtained: [], missing: [11, 12] },
			],
		]);
		expect(screen.getByText("Saved, and Alex was told in the server's notices channel.")).toBeTruthy();
		// Shown as saved until the stream's data has the change.
		expect(theirs('Kirin').checked).toBe(false);
		expect(theirs('Kirin').disabled).toBe(true);

		const members = viewerPage().page.members;
		send(moderatorPage([members[0]!, { name: 'Alex', obtained: bits(2) }, members[2]!]));

		expect(screen.queryByRole('region', { name: 'Editing a member' })).toBeNull();
		expect(screen.queryByRole('checkbox', { name: /Alex has it/ })).toBeNull();
	});

	it('says why a Save was refused, keeping the changes, and links the settings for a notices channel', async () => {
		renderPage({ entries: { status: 409, body: { error: 'no-notices-channel' } } });
		send(moderatorPage());
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
		fireEvent.click(theirs('Kirin'));

		fireEvent.click(within(editBar()).getByRole('button', { name: 'Save' }));
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByText(/this server has no notices channel/)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Server settings' }).getAttribute('href')).toBe(
			`/app/servers/${GUILD}/settings`,
		);
		expect(theirs('Kirin').checked).toBe(false);
		expect(within(editBar()).getByRole('button', { name: 'Save' })).toBeTruthy();
	});

	it("opens no other member's column while changes wait, and Discard drops them", () => {
		renderPage();
		send(moderatorPage());
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
		fireEvent.click(theirs('Kirin'));

		for (const button of screen.getAllByRole<HTMLButtonElement>('button', {
			name: "Edit Unknown member 3's entries",
		})) {
			expect(button.disabled).toBe(true);
		}

		fireEvent.click(within(editBar()).getByRole('button', { name: 'Discard' }));

		expect(screen.queryByRole('region', { name: 'Editing a member' })).toBeNull();
		expect(screen.queryByRole('checkbox', { name: /Alex has it/ })).toBeNull();
	});

	it('follows the member when someone before them leaves', async () => {
		const { fetchFn } = renderPage({ entries: saved });
		const [bea, , gone] = viewerPage().page.members;
		send(moderatorPage());
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Unknown member 3's entries" })[0]!);
		fireEvent.click(theirs('Kirin', 'Unknown member 3'));

		// Alex left: the member is second now, and "Unknown member 2".
		send(moderatorPage([bea!, gone!], [10, 30]));
		fireEvent.click(within(editBar()).getByRole('button', { name: 'Save' }));
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(posted(fetchFn)[0]![1]).toMatchObject({ member: { place: 1, joinedAt: 30 } });
	});

	it("can't save changes to a member who has left the collection", () => {
		renderPage();
		const [bea, alex] = viewerPage().page.members;
		send(moderatorPage());
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Unknown member 3's entries" })[0]!);
		fireEvent.click(theirs('Kirin', 'Unknown member 3'));

		send(moderatorPage([bea!, alex!], [10, 20]));

		expect(within(editBar()).getByText(/has left the collection meanwhile/)).toBeTruthy();
		expect(within(editBar()).getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
	});

	it('adds the column of a member it edits who is not pinned, past MAX_PINS members', () => {
		renderPage();
		const members = crowd(MAX_PINS + 2);
		send(
			moderatorPage(
				members,
				members.map((_, i) => i + 1),
				null,
			),
		);
		expect(gridHeader().some((cell) => cell?.startsWith('Member 3'))).toBe(false);

		fireEvent.click(screen.getByRole('button', { name: "Edit Member 3's entries" }));

		expect(gridHeader()).toContain('Member 3 (editing)');
	});

	// The Save's answer waits on Discord for the notice; the stream's data often comes first.
	it('ends the edit at the answer when the stream brought the change first, opening no one else meanwhile', async () => {
		let answer: () => void = () => {};
		renderPage({ entries: saved, hold: new Promise<void>((resolve) => (answer = resolve)) });
		send(moderatorPage());
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
		fireEvent.click(theirs('Kirin'));
		fireEvent.click(within(editBar()).getByRole('button', { name: 'Save' }));
		await act(() => vi.advanceTimersByTimeAsync(0));

		const members = viewerPage().page.members;
		send(moderatorPage([members[0]!, { name: 'Alex', obtained: bits(1, 2) }, members[2]!]));
		for (const button of screen.getAllByRole<HTMLButtonElement>('button', {
			name: "Edit Unknown member 3's entries",
		})) {
			expect(button.disabled).toBe(true);
		}

		answer();
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.queryByRole('region', { name: 'Editing a member' })).toBeNull();
		expect(screen.queryByRole('checkbox', { name: /Alex has it/ })).toBeNull();
		expect(screen.getByText("Saved, and Alex was told in the server's notices channel.")).toBeTruthy();
	});

	it('ends the edit at once for a Save that changed nothing, and says so', async () => {
		renderPage({ entries: { status: 200, body: { changed: 0, skipped: 0, told: false } } });
		send(moderatorPage());
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
		fireEvent.click(theirs('Kirin'));

		fireEvent.click(within(editBar()).getByRole('button', { name: 'Save' }));
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.queryByRole('region', { name: 'Editing a member' })).toBeNull();
		expect(screen.getByText("Nothing to save: Alex's entries were already so.")).toBeTruthy();
	});

	describe('taking a member out', () => {
		const takeOutButton = () =>
			within(editBar()).getByRole<HTMLButtonElement>('button', { name: 'Take out of this collection…' });

		it('asks first, naming how many items they have, then takes them out by place and joining time', async () => {
			const { fetchFn } = renderPage();
			send(moderatorPage());
			fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);

			fireEvent.click(takeOutButton());

			expect(
				within(editBar()).getByText(/Take Alex out of FF14 Mounts, with their entries \(3 items obtained\)\?/),
			).toBeTruthy();
			expect(theirs('Kirin').disabled).toBe(true);
			expect(fetchFn).not.toHaveBeenCalled();

			fireEvent.click(within(editBar()).getByRole('button', { name: 'Take out' }));
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(posted(fetchFn)).toEqual([
				[`/api/servers/${GUILD}/collections/7/members/remove`, { member: { place: 1, joinedAt: 20 } }],
			]);
			expect(screen.queryByRole('region', { name: 'Editing a member' })).toBeNull();
			expect(
				screen.getByText("Took Alex out of the collection, and they were told in the server's notices channel."),
			).toBeTruthy();
		});

		it('goes back to editing on Cancel, sending nothing', () => {
			const { fetchFn } = renderPage();
			send(moderatorPage());
			fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
			fireEvent.click(takeOutButton());

			fireEvent.click(within(editBar()).getByRole('button', { name: 'Cancel' }));

			expect(takeOutButton().disabled).toBe(false);
			expect(theirs('Kirin').disabled).toBe(false);
			expect(fetchFn).not.toHaveBeenCalled();
		});

		it('is not offered while changes wait for a Save', () => {
			renderPage();
			send(moderatorPage());
			fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);

			fireEvent.click(theirs('Kirin'));

			expect(takeOutButton().disabled).toBe(true);
		});

		it('says why it was refused, keeping the member open, and links the settings for a notices channel', async () => {
			renderPage({ remove: { status: 409, body: { error: 'bot-cannot-post' } } });
			send(moderatorPage());
			fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
			fireEvent.click(takeOutButton());

			fireEvent.click(within(editBar()).getByRole('button', { name: 'Take out' }));
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(
				screen.getByText(/^No one was taken out: the bot can't post in the server's notices channel/),
			).toBeTruthy();
			expect(screen.getByRole('link', { name: 'Server settings' })).toBeTruthy();
			expect(takeOutButton().disabled).toBe(false);
		});

		it('moves focus to the question, and back to the button on Cancel', () => {
			renderPage();
			send(moderatorPage());
			fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);

			fireEvent.click(takeOutButton());

			const confirm = within(editBar()).getByRole('button', { name: 'Take out' });
			expect(document.activeElement).toBe(confirm);
			expect(confirm.className).toBe('button-danger');
			expect(confirm.getAttribute('aria-describedby')).toBe('take-out-question');
			expect(document.getElementById('take-out-question')!.textContent).toMatch(/^Take Alex out of FF14 Mounts/);

			fireEvent.click(within(editBar()).getByRole('button', { name: 'Cancel' }));

			expect(document.activeElement).toBe(takeOutButton());
		});

		// Its answer waits on Discord for the notice; the stream's data often comes first.
		it('opens no one else while it is sent, keeps saying so when the stream drops the member first, and ends at the answer', async () => {
			let answer: () => void = () => {};
			renderPage({
				remove: { status: 200, body: { entries: 3, notice: 'refused' } },
				hold: new Promise<void>((resolve) => (answer = resolve)),
			});
			send(moderatorPage());
			fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
			fireEvent.click(takeOutButton());
			fireEvent.click(within(editBar()).getByRole('button', { name: 'Take out' }));
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(within(editBar()).getByText('Taking Alex out of the collection…')).toBeTruthy();
			expect(document.activeElement).toBe(editBar());
			expect(within(editBar()).getByRole<HTMLButtonElement>('button', { name: 'Discard' }).disabled).toBe(true);
			for (const button of screen.getAllByRole<HTMLButtonElement>('button', {
				name: "Edit Unknown member 3's entries",
			})) {
				expect(button.disabled).toBe(true);
			}

			const [bea, , gone] = viewerPage().page.members;
			send(moderatorPage([bea!, gone!], [10, 30]));
			expect(within(editBar()).getByText('Taking Alex out of the collection…')).toBeTruthy();

			answer();
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(screen.queryByRole('region', { name: 'Editing a member' })).toBeNull();
			expect(
				screen.getByText(
					'Took Alex out of the collection, but Discord refused the message telling them, so please let them know.',
				),
			).toBeTruthy();
		});

		it('is offered in a collection with no items', async () => {
			const { fetchFn } = renderPage();
			const page = moderatorPage();
			send({ ...page, page: { ...page.page, categories: [], items: [] } });
			fireEvent.click(screen.getByRole('button', { name: "Edit Alex's entries" }));

			fireEvent.click(takeOutButton());
			expect(within(editBar()).getByText(/with their entries \(0 items obtained\)/)).toBeTruthy();
			fireEvent.click(within(editBar()).getByRole('button', { name: 'Take out' }));
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(posted(fetchFn)).toEqual([
				[`/api/servers/${GUILD}/collections/7/members/remove`, { member: { place: 1, joinedAt: 20 } }],
			]);
		});

		it('says no one was told of a member who had left the server', async () => {
			renderPage({ remove: { status: 200, body: { entries: 3, notice: 'left-server' } } });
			send(moderatorPage());
			fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
			fireEvent.click(takeOutButton());

			fireEvent.click(within(editBar()).getByRole('button', { name: 'Take out' }));
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(
				screen.getByText("Took Alex out of the collection. They've left the server, so no one was told."),
			).toBeTruthy();
		});
	});

	it('says a moderator who lost the role can no longer save, not that the member left', () => {
		renderPage();
		send(moderatorPage());
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
		fireEvent.click(theirs('Kirin'));

		send(viewerPage());

		expect(within(editBar()).getByText(/no longer a moderator here/)).toBeTruthy();
		expect(within(editBar()).queryByText(/left the collection/)).toBeNull();
		expect(within(editBar()).getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
	});

	it('asks before the page is left with changes not saved', () => {
		renderPage();
		send(moderatorPage());
		const leave = () => {
			const event = new Event('beforeunload', { cancelable: true });
			window.dispatchEvent(event);
			return event.defaultPrevented;
		};
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
		expect(leave()).toBe(false);

		fireEvent.click(theirs('Kirin'));
		expect(leave()).toBe(true);

		// Ticked back: nothing would be lost.
		fireEvent.click(theirs('Kirin'));
		expect(leave()).toBe(false);
	});

	it("asks before another of /app's pages opens in place over changes not saved", () => {
		const confirm = vi.fn(() => false);
		vi.stubGlobal('confirm', confirm);
		vi.stubGlobal('scrollTo', vi.fn());
		window.history.replaceState(null, '', `/app/servers/${GUILD}/collections/7`);
		renderPage();
		send(moderatorPage());
		fireEvent.click(screen.getAllByRole('button', { name: "Edit Alex's entries" })[0]!);
		fireEvent.click(theirs('Kirin'));

		expect(navigate(`/app/servers/${GUILD}/settings`)).toBe(false);
		expect(confirm).toHaveBeenCalledWith(LEAVE_QUESTION);
		expect(window.location.pathname).toBe(`/app/servers/${GUILD}/collections/7`);

		// Ticked back: nothing to ask about.
		fireEvent.click(theirs('Kirin'));
		confirm.mockClear();
		expect(navigate(`/app/servers/${GUILD}/settings`)).toBe(true);
		expect(confirm).not.toHaveBeenCalled();
	});

	it('closes its stream when another page takes its place', () => {
		const { unmount } = render(
			<CollectionPage
				guildId={GUILD}
				collectionId={8}
				fetchFn={vi.fn() as unknown as typeof fetch}
				EventSourceImpl={FakeEventSource as unknown as typeof EventSource}
			/>,
		);
		const opened = stream();
		unmount();

		expect(opened.readyState).toBe(FakeEventSource.CLOSED);
	});
});
