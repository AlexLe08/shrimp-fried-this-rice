import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerNav } from '../src/ServerNav.tsx';
import { loadServerSummary, type ServerPages } from '../src/serverNav.ts';

const GUILD = '123456789012345678';

const ALL: ServerPages = {
	settings: true,
	automations: true,
	reminders: true,
	minecraft: true,
	minecraftAccounts: true,
	ffxiv: true,
	collections: true,
};
const NONE: ServerPages = {
	settings: false,
	automations: false,
	reminders: false,
	minecraft: false,
	minecraftAccounts: false,
	ffxiv: false,
	collections: false,
};

function answering(answer: Response | Error) {
	return vi.fn(() => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)));
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('loadServerSummary', () => {
	it("asks the server's route, uncached, and gives its name and pages", async () => {
		const fetchFn = answering(json({ name: 'Shrimp Hall', pages: ALL }));

		expect(await loadServerSummary(GUILD, fetchFn as unknown as typeof fetch)).toEqual({
			name: 'Shrimp Hall',
			pages: ALL,
		});
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}`, { cache: 'no-store' });
	});

	it.each([
		['a refusal', json({ error: 'not-found' }, 404)],
		['an answer missing a page', json({ name: 'Shrimp Hall', pages: { ...ALL, settings: undefined } })],
		['no name', json({ pages: ALL })],
		['not JSON', new Response('<html>', { status: 502 })],
		['no answer', new TypeError('Failed to fetch')],
	])('is null for %s', async (_case, answer) => {
		expect(await loadServerSummary(GUILD, answering(answer) as unknown as typeof fetch)).toBeNull();
	});
});

describe('ServerNav', () => {
	afterEach(() => {
		cleanup();
	});

	const renderNav = (pages: ServerPages, current: keyof ServerPages = 'collections') =>
		render(
			<ServerNav
				guildId={GUILD}
				current={current}
				fetchFn={answering(json({ name: 'Shrimp Hall', pages })) as unknown as typeof fetch}
			/>,
		);

	it("lists every page an admin owner may open, the bot's own pages as dashboard links, marking the one open", async () => {
		renderNav(ALL, 'settings');

		const nav = await screen.findByRole('navigation', { name: 'Shrimp Hall' });
		expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Settings');
		const links = Object.fromEntries(
			screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
		);
		expect(links).toEqual({
			Reminders: `/app/servers/${GUILD}/reminders`,
			'Minecraft servers': `/app/servers/${GUILD}/minecraft`,
			Automations: `/app/servers/${GUILD}/automations`,
			'My Minecraft accounts': `/app/servers/${GUILD}/minecraft/accounts`,
			FFXIV: `/app/servers/${GUILD}/ffxiv`,
			Collections: `/app/servers/${GUILD}/collections`,
			'All your servers': '/app/',
		});
	});

	it('lists only the pages a plain member may open, so none would answer them 404', async () => {
		renderNav({ ...NONE, collections: true, minecraftAccounts: true });

		await screen.findByRole('navigation', { name: 'Shrimp Hall' });
		expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
		expect(screen.queryByRole('link', { name: 'Automations' })).toBeNull();
		expect(screen.queryByRole('link', { name: 'Reminders' })).toBeNull();
		expect(screen.queryByRole('link', { name: 'FFXIV' })).toBeNull();
		expect(screen.getByRole('link', { name: 'My Minecraft accounts' })).toBeTruthy();
		expect(screen.getByText('Collections').getAttribute('aria-current')).toBe('page');
	});

	it("lists the FFXIV page for a moderator, who has none of the admins' pages (decision 0030)", async () => {
		renderNav({ ...NONE, ffxiv: true, collections: true });

		await screen.findByRole('navigation', { name: 'Shrimp Hall' });
		expect(screen.getByRole('link', { name: 'FFXIV' }).getAttribute('href')).toBe(`/app/servers/${GUILD}/ffxiv`);
		expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
	});

	it("shows nothing when the bot doesn't answer, leaving the page to say why", async () => {
		const fetchFn = answering(new TypeError('Failed to fetch'));
		const { container } = render(
			<ServerNav guildId={GUILD} current="settings" fetchFn={fetchFn as unknown as typeof fetch} />,
		);

		await vi.waitFor(() => expect(fetchFn).toHaveBeenCalled());
		expect(container.querySelector('nav')).toBeNull();
	});
});
