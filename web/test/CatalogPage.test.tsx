import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogPage } from '../src/CatalogPage.tsx';
import type { Catalog } from '../src/catalog.ts';

const GUILD = '123456789012345678';
const BASE = `/api/servers/${GUILD}/collections/7`;

const catalog = (name = 'FF14 Mounts'): Catalog => ({
	collection: { id: 7, name },
	categories: ['Trials', 'Hunts'],
	items: [
		{ id: 11, name: 'Kirin', category: 'Trials', obtained: 2 },
		{ id: 12, name: 'Ixion', category: 'Trials', obtained: 0 },
		{ id: 13, name: 'Fox', category: 'Hunts', obtained: 1 },
	],
	members: 3,
});

type Answer = { status: number; body: unknown };

/** The items' table as text: each row's name, category and how many have it. */
const itemRows = () =>
	within(screen.getByRole('table'))
		.getAllByRole('row')
		.slice(1)
		.map((row) => [...row.querySelectorAll('th, td')].slice(1, 4).map((cell) => cell.textContent));

/** The bot as the page asks it: the catalog, then what each change answers. */
function renderPage({
	load = [{ status: 200, body: catalog() }] as Answer[],
	rename = { status: 200, body: { name: 'Mounts' } } as Answer,
	remove = { status: 200, body: { deleted: true } } as Answer,
	addItem = { status: 200, body: { id: 14, name: 'Bismarck', category: 'Trials' } } as Answer,
	editItem = { status: 200, body: { id: 11, name: 'Kirin (Gold)', category: 'Trials' } } as Answer,
	removeItems = { status: 200, body: { removed: 2 } } as Answer,
} = {}) {
	let loads = 0;
	const fetchFn = vi.fn((url: string) => {
		const answer = url.endsWith('/rename')
			? rename
			: url.endsWith('/delete')
				? remove
				: url.endsWith('/items')
					? addItem
					: url.endsWith('/items/edit')
						? editItem
						: url.endsWith('/items/remove')
							? removeItems
							: load[Math.min(loads++, load.length - 1)]!;
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
	const navigate = vi.fn();
	render(
		<CatalogPage guildId={GUILD} collectionId={7} fetchFn={fetchFn as unknown as typeof fetch} navigate={navigate} />,
	);
	return { fetchFn, navigate };
}

describe("a collection's catalog (B8e)", () => {
	afterEach(() => {
		cleanup();
	});

	it('shows its name and items in order, with how many have each, linking the collection', async () => {
		const { fetchFn } = renderPage();

		expect(await screen.findByRole('heading', { name: 'FF14 Mounts: catalog' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith(`${BASE}/catalog`, { cache: 'no-store' });
		expect(itemRows()).toEqual([
			['Kirin', 'Trials', '2'],
			['Ixion', 'Trials', '0'],
			['Fox', 'Hunts', '1'],
		]);
		expect(screen.getByRole('link', { name: 'Open the collection' }).getAttribute('href')).toBe(
			`/app/servers/${GUILD}/collections/7`,
		);
	});

	it('says when it has no items yet', async () => {
		renderPage({ load: [{ status: 200, body: { ...catalog(), categories: [], items: [] } }] });

		expect(await screen.findByText(/No items yet/)).toBeTruthy();
	});

	it('renames it, reading the catalog again', async () => {
		const { fetchFn } = renderPage({
			load: [
				{ status: 200, body: catalog() },
				{ status: 200, body: catalog('Mounts') },
			],
		});
		const name = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Name' });
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Rename' }).disabled).toBe(true);

		fireEvent.change(name, { target: { value: 'Mounts' } });
		fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

		expect(await screen.findByText('Renamed to “Mounts”.')).toBeTruthy();
		expect(await screen.findByRole('heading', { name: 'Mounts: catalog' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith(`${BASE}/rename`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name: 'Mounts' }),
		});
	});

	it("says why a rename was refused, keeping what's there", async () => {
		renderPage({ rename: { status: 409, body: { error: 'duplicate' } } });

		fireEvent.change(await screen.findByRole('textbox', { name: 'Name' }), { target: { value: 'Minions' } });
		fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

		expect(await screen.findByText('This server already has a collection named “Minions”.')).toBeTruthy();
		expect(screen.getByRole('heading', { name: 'FF14 Mounts: catalog' })).toBeTruthy();
	});

	it('deletes it after a confirmation naming what goes, then goes to the collections', async () => {
		const { fetchFn, navigate } = renderPage();

		fireEvent.click(await screen.findByRole('button', { name: 'Delete this collection…' }));
		expect(
			screen.getByText("Delete “FF14 Mounts” with its 3 items and the entries of its 3 members? This can't be undone."),
		).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(`/app/servers/${GUILD}/collections`));
		expect(fetchFn).toHaveBeenCalledWith(`${BASE}/delete`, { method: 'POST' });
	});

	it('keeps the rename when the read after it fails, rather than saying nothing changed', async () => {
		renderPage({
			load: [
				{ status: 200, body: catalog() },
				{ status: 502, body: {} },
			],
		});

		fireEvent.change(await screen.findByRole('textbox', { name: 'Name' }), { target: { value: 'Mounts' } });
		fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

		expect(await screen.findByText('Renamed to “Mounts”.')).toBeTruthy();
		expect(screen.getByRole('heading', { name: 'Mounts: catalog' })).toBeTruthy();
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Rename' }).disabled).toBe(true);
	});

	it('shows the collection gone when a rename finds it deleted meanwhile', async () => {
		renderPage({ rename: { status: 404, body: { error: 'not-found' } } });

		fireEvent.change(await screen.findByRole('textbox', { name: 'Name' }), { target: { value: 'Mounts' } });
		fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

		expect(await screen.findByRole('link', { name: 'Go to the collections' })).toBeTruthy();
		expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
	});

	it('offers no rename for a blank name', async () => {
		renderPage();

		fireEvent.change(await screen.findByRole('textbox', { name: 'Name' }), { target: { value: '   ' } });

		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Rename' }).disabled).toBe(true);
	});

	it('moves focus to the confirmation, and back to the button on Cancel', async () => {
		renderPage();

		fireEvent.click(await screen.findByRole('button', { name: 'Delete this collection…' }));
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
		// The confirming Delete is the danger form; the one that asked wasn't.
		expect(screen.getByRole('button', { name: 'Delete' }).className).toBe('button-danger');
		expect(screen.queryByRole('button', { name: 'Delete this collection…' })).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete this collection…' }));
	});

	it('goes to the collections too when it had been deleted already', async () => {
		const { navigate } = renderPage({ remove: { status: 200, body: { deleted: false } } });

		fireEvent.click(await screen.findByRole('button', { name: 'Delete this collection…' }));
		fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(`/app/servers/${GUILD}/collections`));
	});

	it('deletes nothing when cancelled', async () => {
		const { fetchFn } = renderPage();

		fireEvent.click(await screen.findByRole('button', { name: 'Delete this collection…' }));
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.getByRole('button', { name: 'Delete this collection…' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('says why a delete was refused, staying', async () => {
		const { navigate } = renderPage({ remove: { status: 403, body: { error: 'not-admin' } } });

		fireEvent.click(await screen.findByRole('button', { name: 'Delete this collection…' }));
		fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		expect(await screen.findByText("You're no longer one of the server's admins, so nothing changed.")).toBeTruthy();
		expect(navigate).not.toHaveBeenCalled();
	});

	it('says why it could not load, offering to try again unless signed out or not found', async () => {
		renderPage({
			load: [
				{ status: 429, body: {} },
				{ status: 200, body: catalog() },
			],
		});
		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
		expect(await screen.findByRole('heading', { name: 'FF14 Mounts: catalog' })).toBeTruthy();
		cleanup();

		renderPage({ load: [{ status: 404, body: { error: 'not-found' } }] });
		expect(await screen.findByText(/Not found/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
		expect(screen.getByRole('link', { name: 'Go to the collections' })).toBeTruthy();
	});
});

describe("a collection's items on its catalog (B8f)", () => {
	afterEach(() => {
		cleanup();
	});

	const posted = (fetchFn: ReturnType<typeof vi.fn>, path: string) =>
		fetchFn.mock.calls
			.filter(([url]) => url === `${BASE}${path}`)
			.map(([, init]) => JSON.parse((init as RequestInit).body as string));

	it('adds one, keeping the category for the next, and reads the catalog again', async () => {
		const { fetchFn } = renderPage();

		fireEvent.change(await screen.findByRole('textbox', { name: 'Item name' }), { target: { value: 'Bismarck' } });
		fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'trials' } });
		fireEvent.click(screen.getByRole('button', { name: 'Add' }));

		expect(await screen.findByText('Added “Bismarck” under Trials.')).toBeTruthy();
		expect(posted(fetchFn, '/items')).toEqual([{ name: 'Bismarck', category: 'trials' }]);
		expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Item name' }).value).toBe('');
		expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Category' }).value).toBe('trials');
		await vi.waitFor(() => expect(fetchFn.mock.calls.filter(([url]) => url === `${BASE}/catalog`)).toHaveLength(2));
	});

	it('says why an item was refused', async () => {
		renderPage({ addItem: { status: 409, body: { error: 'duplicate' } } });

		fireEvent.change(await screen.findByRole('textbox', { name: 'Item name' }), { target: { value: 'kirin ' } });
		fireEvent.click(screen.getByRole('button', { name: 'Add' }));

		expect(await screen.findByText('This collection already has an item named “kirin”.')).toBeTruthy();
	});

	it('edits one in place, sending only what changed', async () => {
		const { fetchFn } = renderPage();

		fireEvent.click(await screen.findByRole('button', { name: 'Edit Kirin' }));
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Edit Fox' }).disabled).toBe(true);
		fireEvent.change(screen.getByRole('textbox', { name: 'New name' }), { target: { value: 'Kirin (Gold)' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		expect(await screen.findByText('Saved “Kirin (Gold)” under Trials.')).toBeTruthy();
		expect(posted(fetchFn, '/items/edit')).toEqual([{ item: 11, name: 'Kirin (Gold)' }]);
		expect(screen.queryByRole('textbox', { name: 'New name' })).toBeNull();
	});

	it('sends nothing for an edit that changes nothing, and Cancel leaves it', async () => {
		const { fetchFn } = renderPage();

		fireEvent.click(await screen.findByRole('button', { name: 'Edit Kirin' }));
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		fireEvent.click(await screen.findByRole('button', { name: 'Edit Fox' }));
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.queryByRole('textbox', { name: 'New name' })).toBeNull();
		expect(posted(fetchFn, '/items/edit')).toEqual([]);
	});

	it('removes the items chosen after one confirmation naming the entries that go', async () => {
		const { fetchFn } = renderPage();
		const removeButton = await screen.findByRole<HTMLButtonElement>('button', { name: 'Remove items…' });
		expect(removeButton.disabled).toBe(true);

		fireEvent.click(screen.getByRole('checkbox', { name: 'Select Kirin' }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'Select Fox' }));
		fireEvent.click(screen.getByRole('button', { name: 'Remove 2 items…' }));

		expect(
			screen.getByText("Remove 2 items, with the 3 entries members have for them? This can't be undone."),
		).toBeTruthy();
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove' }));
		expect(screen.getByRole('button', { name: 'Remove' }).className).toBe('button-danger');
		fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

		expect(await screen.findByText('Removed 2 items.')).toBeTruthy();
		expect(posted(fetchFn, '/items/remove')).toEqual([{ items: [11, 13] }]);
	});

	it('chooses every item at once, and gives focus back on Cancel', async () => {
		const { fetchFn } = renderPage();

		fireEvent.click(await screen.findByRole('checkbox', { name: 'Select every item' }));
		fireEvent.click(screen.getByRole('button', { name: 'Remove 3 items…' }));
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove 3 items…' }));
		expect(posted(fetchFn, '/items/remove')).toEqual([]);
	});

	it('forgets a chosen item once the catalog no longer has it', async () => {
		renderPage({
			load: [
				{ status: 200, body: catalog() },
				{ status: 200, body: { ...catalog(), items: catalog().items.filter((item) => item.id !== 13) } },
			],
		});

		fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Fox' }));
		fireEvent.change(screen.getByRole('textbox', { name: 'Item name' }), { target: { value: 'Bismarck' } });
		fireEvent.click(screen.getByRole('button', { name: 'Add' }));

		await vi.waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select Fox' })).toBeNull());
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remove items…' }).disabled).toBe(true);
	});

	it('frees the Edit buttons once the item being edited is removed', async () => {
		renderPage({
			load: [
				{ status: 200, body: catalog() },
				{ status: 200, body: { ...catalog(), items: catalog().items.filter((item) => item.id !== 11) } },
			],
			removeItems: { status: 200, body: { removed: 1 } },
		});

		fireEvent.click(await screen.findByRole('button', { name: 'Edit Kirin' }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'Select Kirin' }));
		fireEvent.click(screen.getByRole('button', { name: 'Remove 1 item…' }));
		fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

		await vi.waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select Kirin' })).toBeNull());
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Edit Fox' }).disabled).toBe(false);
		// The row and its form went: the notice saying what went has focus,
		// moved there in an effect after the answer, which the wait above can beat.
		await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Removed 1 item.').closest('section')));
	});

	it('moves focus into an edit, and back to its Edit on Cancel or Save', async () => {
		renderPage();

		fireEvent.click(await screen.findByRole('button', { name: 'Edit Kirin' }));
		// Once failed in CI with focus on the body (#246), though the click
		// flushes the effect that moves it: waited for, not taken as there at once.
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'New name' })));
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Kirin' }));

		fireEvent.click(screen.getByRole('button', { name: 'Edit Kirin' }));
		fireEvent.change(screen.getByRole('textbox', { name: 'New name' }), { target: { value: 'Kirin (Gold)' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await screen.findByText('Saved “Kirin (Gold)” under Trials.');
		// The Save ends on a fetch, not a click, so React may run the effect that
		// moves focus just after the notice is on the page: CI saw <body> here.
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Kirin' })));
	});

	it('keeps an edit open when the bot refuses it, saying why', async () => {
		renderPage({ editItem: { status: 409, body: { error: 'duplicate' } } });

		fireEvent.click(await screen.findByRole('button', { name: 'Edit Kirin' }));
		fireEvent.change(screen.getByRole('textbox', { name: 'New name' }), { target: { value: 'Ixion' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		expect(await screen.findByText('This collection already has an item named “Ixion”.')).toBeTruthy();
		expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'New name' }).value).toBe('Ixion');
	});

	it('keeps the items chosen when a removal is refused, saying why', async () => {
		renderPage({ removeItems: { status: 403, body: { error: 'not-admin' } } });

		fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Kirin' }));
		fireEvent.click(screen.getByRole('button', { name: 'Remove 1 item…' }));
		fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

		expect(await screen.findByText("You're no longer one of the server's admins, so nothing changed.")).toBeTruthy();
		expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Kirin' }).checked).toBe(true);
	});

	it('ends the page when an item change finds the session over', async () => {
		renderPage({ addItem: { status: 401, body: { error: 'signed-out' } } });

		fireEvent.change(await screen.findByRole('textbox', { name: 'Item name' }), { target: { value: 'Bismarck' } });
		fireEvent.click(screen.getByRole('button', { name: 'Add' }));

		expect(await screen.findByText(/You're signed out/)).toBeTruthy();
		expect(screen.queryByRole('table')).toBeNull();
	});
});
