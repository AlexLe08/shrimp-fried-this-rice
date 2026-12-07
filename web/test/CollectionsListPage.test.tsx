import { cleanup, render, screen } from '@testing-library/react';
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

	it('says when there are none', async () => {
		render(<CollectionsListPage guildId={GUILD} fetchFn={answering(200, { collections: [] })} navigate={vi.fn()} />);

		expect(await screen.findByText(/no collections yet/)).toBeTruthy();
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
