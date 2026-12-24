import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.tsx';
import { __resetNavigationForTests } from '../src/navigation.ts';

// Its own file: the reminders page is replaced by one that throws as it
// renders, as a page would on data a bot deployed since it loaded sends.
vi.mock('../src/RemindersPage.tsx', () => ({
	RemindersPage: () => {
		throw new TypeError("Cannot read properties of undefined (reading 'map')");
	},
}));

const GUILD = '123456789012345678';
const PAGES = {
	settings: true,
	automations: true,
	reminders: true,
	minecraft: true,
	minecraftAccounts: false,
	ffxiv: true,
	collections: true,
};

function bot() {
	return vi.fn((url: string) => {
		if (url === '/health') return Promise.resolve(new Response('ok'));
		if (url === `/api/servers/${GUILD}`) {
			return Promise.resolve(new Response(JSON.stringify({ name: 'Shrimp Hall', pages: PAGES })));
		}
		return Promise.resolve(new Response(JSON.stringify({ error: 'not-found' }), { status: 404 }));
	}) as unknown as typeof fetch;
}

describe('a page that fails to render', () => {
	beforeEach(() => {
		window.history.replaceState(null, '', `/app/servers/${GUILD}/reminders`);
		vi.stubGlobal('scrollTo', vi.fn());
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		cleanup();
		__resetNavigationForTests();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("shows a problem in the page's place, keeping the server's pages and the bot's status, and says why in the console", async () => {
		render(<App fetchFn={bot()} />);
		const nav = await screen.findByRole('navigation', { name: 'Shrimp Hall' });
		await act(() => Promise.resolve());

		expect(screen.getByText(/This page ran into a problem showing what the bot sent/)).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
		expect(screen.getByText('The bot is reachable.')).toBeTruthy();
		expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Reminders');
		expect(console.error).toHaveBeenCalledWith('A page failed to render:', expect.any(TypeError));
	});

	it('reloads the site on Try again, for the one the bot now matches', async () => {
		const reload = vi.fn();
		vi.stubGlobal('location', { ...window.location, reload });
		render(<App fetchFn={bot()} path={`/app/servers/${GUILD}/reminders`} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		expect(reload).toHaveBeenCalledOnce();
	});

	it('shows the next page opened in place, as the problem was only the one page', async () => {
		render(<App fetchFn={bot()} />);
		const nav = await screen.findByRole('navigation', { name: 'Shrimp Hall' });

		fireEvent.click(within(nav).getByRole('link', { name: 'Settings' }));

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Server settings');
		expect(screen.queryByText(/This page ran into a problem/)).toBeNull();
	});
});
