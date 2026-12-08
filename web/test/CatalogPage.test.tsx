import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogPage } from '../src/CatalogPage.tsx';
import type { Catalog } from '../src/catalog.ts';

const GUILD = '123456789012345678';
const BASE = `/api/servers/${GUILD}/collections/7`;

const catalog = (name = 'FF14 Mounts'): Catalog => ({
	collection: { id: 7, name },
	categories: ['Trials', 'Hunts'],
	items: [
		{ id: 11, name: 'Kirin', category: 'Trials' },
		{ id: 13, name: 'Fox', category: 'Hunts' },
		{ id: 12, name: 'Ixion', category: 'Trials' },
	],
	members: 3,
});

type Answer = { status: number; body: unknown };

/** The bot as the page asks it: the catalog, then what each change answers. */
function renderPage({
	load = [{ status: 200, body: catalog() }] as Answer[],
	rename = { status: 200, body: { name: 'Mounts' } } as Answer,
	remove = { status: 200, body: { deleted: true } } as Answer,
} = {}) {
	let loads = 0;
	const fetchFn = vi.fn((url: string) => {
		const answer = url.endsWith('/rename')
			? rename
			: url.endsWith('/delete')
				? remove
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

	it('shows its name and items by category, linking the collection', async () => {
		const { fetchFn } = renderPage();

		expect(await screen.findByRole('heading', { name: 'FF14 Mounts: catalog' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith(`${BASE}/catalog`, { cache: 'no-store' });
		expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
			'Trials',
			'Hunts',
		]);
		expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Kirin', 'Ixion', 'Fox']);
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
