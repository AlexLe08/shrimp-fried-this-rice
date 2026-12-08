import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollectionsListPage } from '../src/CollectionsListPage.tsx';

const GUILD = '123456789012345678';

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;

describe("a server's collections", () => {
	afterEach(() => {
		cleanup();
	});

	it('lists them, each linking its page, with its items and members', async () => {
		const fetchFn = answering(200, {
			collections: [
				{ id: 7, name: 'FF14 Mounts', items: 32, members: 1 },
				{ id: 8, name: 'Minions', items: 1, members: 0 },
			],
		});
		const navigate = vi.fn();
		render(<CollectionsListPage guildId={GUILD} fetchFn={fetchFn} navigate={navigate} />);

		const link = await screen.findByRole('link', { name: 'FF14 Mounts' });

		expect(link.getAttribute('href')).toBe(`/app/servers/${GUILD}/collections/7`);
		expect(link.parentElement?.textContent).toBe('FF14 Mounts (32 items, 1 member)');
		expect(screen.getByRole('link', { name: 'Minions' }).parentElement?.textContent).toBe(
			'Minions (1 item, 0 members)',
		);
		expect(navigate).not.toHaveBeenCalled();
	});

	it('goes straight to the only one', async () => {
		const navigate = vi.fn();
		const fetchFn = answering(200, { collections: [{ id: 7, name: 'FF14 Mounts', items: 2, members: 1 }] });
		render(<CollectionsListPage guildId={GUILD} fetchFn={fetchFn} navigate={navigate} />);

		await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(`/app/servers/${GUILD}/collections/7`));
		expect(fetchFn).toHaveBeenCalledOnce();
	});

	it('says when there are none, and that an admin creates them', async () => {
		render(<CollectionsListPage guildId={GUILD} fetchFn={answering(200, { collections: [] })} navigate={vi.fn()} />);

		expect(await screen.findByText(/no collections yet\. An admin creates one/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
	});

	describe('for an admin (B8e)', () => {
		const list = (collections: unknown[]) => ({ collections, canAdmin: true });

		it('stays on the list with only one, offering a new collection', async () => {
			const navigate = vi.fn();
			const fetchFn = answering(200, list([{ id: 7, name: 'FF14 Mounts', items: 2, members: 1 }]));
			render(<CollectionsListPage guildId={GUILD} fetchFn={fetchFn} navigate={navigate} />);

			expect(await screen.findByRole('link', { name: 'FF14 Mounts' })).toBeTruthy();
			expect(screen.getByRole('heading', { name: 'New collection' })).toBeTruthy();
			expect(navigate).not.toHaveBeenCalled();
		});

		it('creates one and opens its catalog, keeping the list in the history', async () => {
			const open = vi.fn();
			const fetchFn = vi.fn((_url: string, init?: RequestInit) =>
				Promise.resolve(
					new Response(JSON.stringify(init?.method === 'POST' ? { id: 9, name: 'Minions' } : list([])), {
						status: 200,
					}),
				),
			);
			render(
				<CollectionsListPage
					guildId={GUILD}
					fetchFn={fetchFn as unknown as typeof fetch}
					navigate={vi.fn()}
					open={open}
				/>,
			);

			expect(await screen.findByText(/no collections yet\. Create one below/)).toBeTruthy();
			fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Minions' } });
			fireEvent.click(screen.getByRole('button', { name: 'Create' }));

			await vi.waitFor(() => expect(open).toHaveBeenCalledWith(`/app/servers/${GUILD}/collections/9/catalog`));
			expect(fetchFn).toHaveBeenLastCalledWith(`/api/servers/${GUILD}/collections`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: 'Minions' }),
			});
		});

		it('offers no Create for a blank name, and says a 404 is about who may create', async () => {
			const fetchFn = vi.fn((_url: string, init?: RequestInit) =>
				Promise.resolve(
					init?.method === 'POST'
						? new Response(JSON.stringify({ error: 'not-found' }), { status: 404 })
						: new Response(JSON.stringify(list([])), { status: 200 }),
				),
			);
			render(<CollectionsListPage guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} navigate={vi.fn()} />);

			const name = await screen.findByRole('textbox', { name: 'Name' });
			fireEvent.change(name, { target: { value: '  ' } });
			expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create' }).disabled).toBe(true);
			fireEvent.change(name, { target: { value: 'Minions' } });
			fireEvent.click(screen.getByRole('button', { name: 'Create' }));

			expect(await screen.findByText(/Creating collections is for the server's admins/)).toBeTruthy();
		});

		it('says why the bot refused a name, staying put', async () => {
			const open = vi.fn();
			const fetchFn = vi.fn((_url: string, init?: RequestInit) =>
				Promise.resolve(
					init?.method === 'POST'
						? new Response(JSON.stringify({ error: 'duplicate' }), { status: 409 })
						: new Response(JSON.stringify(list([{ id: 7, name: 'Minions', items: 0, members: 0 }])), { status: 200 }),
				),
			);
			render(
				<CollectionsListPage
					guildId={GUILD}
					fetchFn={fetchFn as unknown as typeof fetch}
					navigate={vi.fn()}
					open={open}
				/>,
			);

			fireEvent.change(await screen.findByRole('textbox', { name: 'Name' }), { target: { value: 'minions ' } });
			fireEvent.click(screen.getByRole('button', { name: 'Create' }));

			expect(await screen.findByText('This server already has a collection named “minions”.')).toBeTruthy();
			expect(open).not.toHaveBeenCalled();
		});
	});

	it('says why it could not load, offering to try again unless signed out or not found', async () => {
		render(<CollectionsListPage guildId={GUILD} fetchFn={answering(429, {})} navigate={vi.fn()} />);
		expect(await screen.findByText(/Too many requests/)).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
		cleanup();

		render(<CollectionsListPage guildId={GUILD} fetchFn={answering(401, {})} navigate={vi.fn()} />);
		expect(await screen.findByText(/signed out/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
	});
});
