import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.tsx';
import { FakeEventSource } from './fakeEventSource.ts';
import { CHECK_EVERY_MS } from '../src/useBotStatus.ts';
import { __resetNavigationForTests, navigate } from '../src/navigation.ts';

type Answer = { version: string | null } | 'down';

/**
 * A fetch answering /health with each answer in turn, the last one from then
 * on, and the home page's server list as for a visitor signed out.
 */
function healthAnswers(...answers: Answer[]) {
	let call = 0;
	return vi.fn((url: string) => {
		if (url !== '/health')
			return Promise.resolve(new Response(JSON.stringify({ error: 'signed-out' }), { status: 401 }));
		const answer = answers[Math.min(call++, answers.length - 1)];
		if (answer === 'down' || answer === undefined) return Promise.reject(new TypeError('Failed to fetch'));
		return Promise.resolve(new Response('ok', { headers: answer.version ? { 'Bot-Version': answer.version } : {} }));
	}) as unknown as typeof fetch;
}

async function renderApp(fetchFn: typeof fetch) {
	render(<App fetchFn={fetchFn} path="/app" />);
	await act(() => vi.advanceTimersByTimeAsync(0));
}

const healthChecks = (fetchFn: typeof fetch) =>
	vi.mocked(fetchFn).mock.calls.filter(([url]) => url === '/health').length;

async function nextCheck() {
	await act(() => vi.advanceTimersByTimeAsync(CHECK_EVERY_MS));
}

describe('the shell page', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
		__resetNavigationForTests();
	});

	it('says the bot is reachable when /health answers', async () => {
		await renderApp(healthAnswers({ version: 'v1' }));

		expect(screen.getByText('The bot is reachable.')).toBeTruthy();
	});

	it("says the bot isn't reachable when /health fails, and checks again", async () => {
		const fetchFn = healthAnswers('down', { version: 'v1' });
		await renderApp(fetchFn);

		expect(screen.getByText(/The bot isn't reachable right now/)).toBeTruthy();

		await nextCheck();

		expect(screen.getByText('The bot is reachable.')).toBeTruthy();
		expect(healthChecks(fetchFn)).toBe(2);
	});

	it('asks for a reload once the bot reports another version than it first did', async () => {
		await renderApp(healthAnswers({ version: 'v1' }, 'down', { version: 'v2' }));
		await nextCheck();
		await nextCheck();

		expect(screen.getByText(/The dashboard was updated/)).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
	});

	it('keeps asking for the reload while the bot restarts again', async () => {
		await renderApp(healthAnswers({ version: 'v1' }, { version: 'v2' }, 'down'));
		await nextCheck();
		await nextCheck();

		expect(screen.getByText(/The dashboard was updated/)).toBeTruthy();
	});

	it('loads the next page in full once the bot reports another version, so it comes from the new site', async () => {
		vi.stubGlobal('scrollTo', vi.fn());
		window.history.replaceState(null, '', '/app/nowhere');
		render(<App fetchFn={healthAnswers({ version: 'v1' }, { version: 'v2' })} path="/app/nowhere" />);
		await act(() => vi.advanceTimersByTimeAsync(0));
		const inPlace = () => {
			let prevented = false;
			// Run after the app's own listener, and keep jsdom from trying to load the page.
			const look = (event: Event) => {
				prevented = event.defaultPrevented;
				event.preventDefault();
			};
			window.addEventListener('click', look);
			fireEvent.click(screen.getByRole('link', { name: 'Go to the dashboard' }));
			window.removeEventListener('click', look);
			return prevented;
		};

		expect(inPlace()).toBe(true);
		await nextCheck();
		expect(screen.getByText(/The dashboard was updated/)).toBeTruthy();
		expect(inPlace()).toBe(false);
	});

	it('does not ask for a reload while the version stays the same, or is unknown', async () => {
		await renderApp(healthAnswers({ version: 'v1' }, { version: null }, { version: 'v1' }));
		await nextCheck();
		await nextCheck();

		expect(screen.getByText('The bot is reachable.')).toBeTruthy();
	});

	it("opens a server's collections at the path who sees usernames had before decision 0029, with the bot's status", async () => {
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(url === '/health' ? new Response('ok') : new Response(JSON.stringify({ collections: [] }))),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/collection-settings" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { name: 'Collections' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/collections', { cache: 'no-store' });
		expect(fetchFn).not.toHaveBeenCalledWith('/api/servers/123456789012345678/collection-settings', expect.anything());
		expect(screen.getByText('The bot is reachable.')).toBeTruthy();
	});

	it("shows a server's settings at their path", async () => {
		const settings = {
			manageServerIsAdmin: false,
			adminRoleIds: ['1'],
			moderatorRoleIds: [],
			choices: [{ id: '1', name: 'Admins' }],
			maxRoles: 10,
			canChangeAdmins: true,
		};
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(url === '/health' ? new Response('ok') : new Response(JSON.stringify(settings))),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/settings" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { name: 'Server settings' })).toBeTruthy();
		expect(screen.getByRole<HTMLSelectElement>('combobox', { name: /Admins/ }).value).toBe('admin');
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/settings', { cache: 'no-store' });
	});

	it("shows a server's reminders at their path, with Reminders marked in the server's pages", async () => {
		const pages = {
			settings: true,
			automations: true,
			reminders: true,
			minecraft: true,
			minecraftAccounts: false,
			ffxiv: true,
			collections: true,
		};
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(
				url === '/health'
					? new Response('ok')
					: url === '/api/servers/123456789012345678'
						? new Response(JSON.stringify({ name: 'Shrimp Hall', pages }))
						: new Response(JSON.stringify({ masterEnabled: true, max: 20, now: 0, reminders: [] })),
			),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/reminders" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Reminders');
		expect(screen.getByText(/No reminders yet/)).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/reminders', { cache: 'no-store' });
		const nav = screen.getByRole('navigation', { name: 'Shrimp Hall' });
		expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Reminders');
	});

	it("shows a member's Minecraft accounts at their path, marked in the server's pages", async () => {
		const pages = {
			settings: false,
			automations: false,
			reminders: false,
			minecraft: false,
			minecraftAccounts: true,
			ffxiv: false,
			collections: false,
		};
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(
				url === '/health'
					? new Response('ok')
					: url === '/api/servers/123456789012345678'
						? new Response(JSON.stringify({ name: 'Shrimp Hall', pages }))
						: new Response(JSON.stringify({ bridges: [], links: [] })),
			),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/minecraft/accounts" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('My Minecraft accounts');
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/minecraft/accounts', { cache: 'no-store' });
		const nav = screen.getByRole('navigation', { name: 'Shrimp Hall' });
		expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('My Minecraft accounts');
	});

	it("shows a server's Minecraft servers at their path, marked in the server's pages", async () => {
		const pages = {
			settings: true,
			automations: true,
			reminders: true,
			minecraft: true,
			minecraftAccounts: false,
			ffxiv: true,
			collections: true,
		};
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(
				url === '/health'
					? new Response('ok')
					: url === '/api/servers/123456789012345678'
						? new Response(JSON.stringify({ name: 'Shrimp Hall', pages }))
						: new Response(JSON.stringify({ bridges: [], max: 10, adminRoles: [] })),
			),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/minecraft" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Minecraft servers');
		expect(screen.getByText('No Minecraft servers paired yet.')).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/minecraft', { cache: 'no-store' });
		const nav = screen.getByRole('navigation', { name: 'Shrimp Hall' });
		expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Minecraft servers');
	});

	it("shows pairing at its path, within the server's Minecraft servers", async () => {
		const pages = {
			settings: true,
			automations: true,
			reminders: true,
			minecraft: true,
			minecraftAccounts: false,
			ffxiv: true,
			collections: true,
		};
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(
				url === '/health'
					? new Response('ok')
					: url === '/api/servers/123456789012345678'
						? new Response(JSON.stringify({ name: 'Shrimp Hall', pages }))
						: new Response(JSON.stringify({ token: 't', choices: [{ id: 'c1', name: 'mc-chat' }] })),
			),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/minecraft/new" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Add a Minecraft server');
		expect(screen.getByRole('button', { name: 'Pair' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/minecraft/new', { cache: 'no-store' });
		expect(screen.getByRole('link', { name: 'Minecraft servers' }).getAttribute('aria-current')).toBe('location');
	});

	it("shows a Minecraft server's settings at its path, within the server's Minecraft servers", async () => {
		const pages = {
			settings: true,
			automations: true,
			reminders: true,
			minecraft: true,
			minecraftAccounts: false,
			ffxiv: true,
			collections: true,
		};
		const settings = {
			id: 'AbCdEfGhIjKlMnOpQr_-12',
			settings: {
				serverName: 'Survival',
				prefix: '[Discord]',
				colour: 'gold',
				defaultPicture: '',
				hiddenPosts: [],
				down: { reactions: true, notice: true, noticeGapMinutes: 10, emoji: '⛔' },
			},
			gapMinutes: { min: 1, max: 1440 },
			missingToMark: [],
			markEmojiUnknown: false,
		};
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(
				url === '/health'
					? new Response('ok')
					: url === '/api/servers/123456789012345678'
						? new Response(JSON.stringify({ name: 'Shrimp Hall', pages }))
						: new Response(JSON.stringify(settings)),
			),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/minecraft/bridges/AbCdEfGhIjKlMnOpQr_-12" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Survival's settings");
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/minecraft/bridges/AbCdEfGhIjKlMnOpQr_-12', {
			cache: 'no-store',
		});
		expect(screen.getByRole('link', { name: 'Minecraft servers' }).getAttribute('aria-current')).toBe('location');
	});

	it.each([
		['regenerate', { serverName: 'Survival', token: 't1' }, "Regenerate Survival's config", '/regenerate'],
		['remove', { settings: { serverName: 'Survival' } }, 'Remove Survival', ''],
	])(
		"shows a Minecraft server's %s page at its path, within the server's Minecraft servers (P9)",
		async (sub, body, title, asked) => {
			const bridgePath = '/api/servers/123456789012345678/minecraft/bridges/AbCdEfGhIjKlMnOpQr_-12';
			const full = {
				id: 'AbCdEfGhIjKlMnOpQr_-12',
				settings: {
					serverName: 'Survival',
					prefix: '[Discord]',
					colour: 'gold',
					defaultPicture: '',
					hiddenPosts: [],
					down: { reactions: true, notice: true, noticeGapMinutes: 10, emoji: '⛔' },
				},
				gapMinutes: { min: 1, max: 1440 },
				missingToMark: [],
				markEmojiUnknown: false,
			};
			const fetchFn = vi.fn((url: string) =>
				Promise.resolve(
					url === '/health'
						? new Response('ok')
						: url === '/api/servers/123456789012345678'
							? new Response(
									JSON.stringify({
										name: 'Shrimp Hall',
										pages: {
											settings: true,
											automations: true,
											reminders: true,
											minecraft: true,
											minecraftAccounts: false,
											ffxiv: true,
											collections: true,
										},
									}),
								)
							: new Response(JSON.stringify('token' in body ? body : full)),
				),
			) as unknown as typeof fetch;
			render(
				<App
					fetchFn={fetchFn}
					path={`/app/servers/123456789012345678/minecraft/bridges/AbCdEfGhIjKlMnOpQr_-12/${sub}`}
				/>,
			);
			await act(() => vi.advanceTimersByTimeAsync(0));

			expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(title);
			expect(fetchFn).toHaveBeenCalledWith(`${bridgePath}${asked}`, { cache: 'no-store' });
			expect(screen.getByRole('link', { name: 'Minecraft servers' }).getAttribute('aria-current')).toBe('location');
		},
	);

	it("shows a server's FFXIV page at its path, with its follow-ups, trial members and Lodestone sections loaded on their own", async () => {
		vi.stubGlobal('EventSource', FakeEventSource);
		FakeEventSource.opened = [];
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(url === '/health' ? new Response('ok') : new Response('{}', { status: 404 })),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/ffxiv" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('FFXIV');
		expect(screen.getByRole('heading', { name: 'Trial member follow-ups' })).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/ffxiv/follow-ups', { cache: 'no-store' });
		expect(fetchFn).toHaveBeenCalledWith('/api/servers/123456789012345678/ffxiv/lodestone', { cache: 'no-store' });
		expect(screen.getByRole('heading', { name: 'Trial members' })).toBeTruthy();
		expect(FakeEventSource.opened.map((source) => source.url)).toEqual([
			'/api/servers/123456789012345678/ffxiv/trial-members/events',
		]);
		// Answered 404, as a moderator the admins haven't let see it is: no section.
		expect(screen.queryByRole('heading', { name: 'Lodestone news' })).toBeNull();
	});

	it("puts the server's pages beside one about a server, and none beside the home page", async () => {
		const pages = {
			settings: true,
			automations: true,
			reminders: true,
			minecraft: true,
			minecraftAccounts: false,
			ffxiv: true,
			collections: true,
		};
		const fetchFn = vi.fn((url: string) =>
			Promise.resolve(
				url === '/health'
					? new Response('ok')
					: url === '/api/servers/123456789012345678'
						? new Response(JSON.stringify({ name: 'Shrimp Hall', pages }))
						: new Response(JSON.stringify({ collections: [] })),
			),
		) as unknown as typeof fetch;
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/collections" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		const nav = screen.getByRole('navigation', { name: 'Shrimp Hall' });
		expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Collections');
		cleanup();

		// Within one collection, Collections links back to the list. The page's stream needs an EventSource, which jsdom lacks.
		vi.stubGlobal('EventSource', FakeEventSource);
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/collections/7" />);
		await act(() => vi.advanceTimersByTimeAsync(0));
		const back = screen.getByRole('link', { name: 'Collections' });
		expect(back.getAttribute('href')).toBe('/app/servers/123456789012345678/collections');
		expect(back.getAttribute('aria-current')).toBe('location');
		cleanup();

		// A collection's catalog (B8e) is within Collections too.
		render(<App fetchFn={fetchFn} path="/app/servers/123456789012345678/collections/7/catalog" />);
		await act(() => vi.advanceTimersByTimeAsync(0));
		expect(screen.getByRole('link', { name: 'Collections' }).getAttribute('aria-current')).toBe('location');
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Catalog');
		cleanup();

		vi.unstubAllGlobals();
		render(<App fetchFn={fetchFn} path="/app" />);
		await act(() => vi.advanceTimersByTimeAsync(0));
		expect(screen.queryByRole('navigation')).toBeNull();
	});

	it('says a path it has no page for is not found, linking the home page', async () => {
		render(<App fetchFn={healthAnswers({ version: 'v1' })} path="/app/nothing-here" />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Go to the dashboard' }).getAttribute('href')).toBe('/app/');
	});

	it.each(['/app', '/app/'])('shows the home page at %s, offering login when signed out', async (path) => {
		const fetchFn = healthAnswers({ version: 'v1' });
		render(<App fetchFn={fetchFn} path={path} />);
		await act(() => vi.advanceTimersByTimeAsync(0));

		expect(screen.getByRole('link', { name: 'Log in with Discord' }).getAttribute('href')).toBe('/login');
		expect(fetchFn).toHaveBeenCalledWith('/api/servers', { cache: 'no-store' });
	});

	it('stops checking when the page goes away', async () => {
		const fetchFn = healthAnswers({ version: 'v1' });
		await renderApp(fetchFn);
		cleanup();
		await nextCheck();

		expect(healthChecks(fetchFn)).toBe(1);
	});
});

describe('moving between pages in place', () => {
	const GUILD = '123456789012345678';
	const OTHER = '223456789012345678';
	const ALL_PAGES = {
		settings: true,
		automations: true,
		reminders: true,
		minecraft: true,
		minecraftAccounts: true,
		ffxiv: true,
		collections: true,
	};

	// The bot as for an admin of two servers, signed out of the server list; each page's own data is refused, which the page says.
	function bot() {
		return vi.fn((url: string) => {
			if (url === '/health') return Promise.resolve(new Response('ok', { headers: { 'Bot-Version': 'v1' } }));
			if (url === `/api/servers/${GUILD}`) {
				return Promise.resolve(new Response(JSON.stringify({ name: 'Shrimp Hall', pages: ALL_PAGES })));
			}
			if (url === `/api/servers/${OTHER}`) {
				return Promise.resolve(new Response(JSON.stringify({ name: 'Rice Bowl', pages: ALL_PAGES })));
			}
			if (url === '/api/servers') {
				return Promise.resolve(new Response(JSON.stringify({ error: 'signed-out' }), { status: 401 }));
			}
			return Promise.resolve(new Response(JSON.stringify({ error: 'not-found' }), { status: 404 }));
		}) as unknown as typeof fetch;
	}

	const asked = (fetchFn: typeof fetch, path: string) =>
		vi.mocked(fetchFn).mock.calls.filter(([url]) => url === path).length;

	beforeEach(() => {
		window.history.replaceState(null, '', `/app/servers/${GUILD}/reminders`);
		vi.stubGlobal('scrollTo', vi.fn());
	});

	afterEach(() => {
		cleanup();
		__resetNavigationForTests();
		vi.unstubAllGlobals();
	});

	it("opens a server's page from its navigation in place, asking the bot for the navigation once", async () => {
		const fetchFn = bot();
		render(<App fetchFn={fetchFn} />);
		const nav = await screen.findByRole('navigation', { name: 'Shrimp Hall' });

		fireEvent.click(within(nav).getByRole('link', { name: 'Minecraft servers' }));

		expect(window.location.pathname).toBe(`/app/servers/${GUILD}/minecraft`);
		const heading = screen.getByRole('heading', { level: 1 });
		expect(heading.textContent).toBe('Minecraft servers');
		// Where a screen reader or the keyboard carries on from, as after a load.
		expect(document.activeElement).toBe(heading);
		expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Minecraft servers');
		await vi.waitFor(() => expect(asked(fetchFn, `/api/servers/${GUILD}/minecraft`)).toBe(1));

		fireEvent.click(within(nav).getByRole('link', { name: 'Settings' }));
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Server settings');

		expect(asked(fetchFn, `/api/servers/${GUILD}`)).toBe(1);
		// The bot's status keeps its own pace rather than being asked again with each page.
		expect(asked(fetchFn, '/health')).toBe(1);
	});

	it('goes back with the browser to the page before', async () => {
		// The FFXIV page's trial members open a stream, which jsdom doesn't have.
		vi.stubGlobal('EventSource', FakeEventSource);
		render(<App fetchFn={bot()} />);
		const nav = await screen.findByRole('navigation', { name: 'Shrimp Hall' });
		fireEvent.click(within(nav).getByRole('link', { name: 'FFXIV' }));
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('FFXIV');

		act(() => window.history.back());

		await vi.waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Reminders'));
		expect(window.location.pathname).toBe(`/app/servers/${GUILD}/reminders`);
	});

	it("loads another server's navigation afresh, showing nothing of the last one's meanwhile", async () => {
		const fetchFn = bot();
		render(<App fetchFn={fetchFn} />);
		await screen.findByRole('navigation', { name: 'Shrimp Hall' });

		act(() => {
			navigate(`/app/servers/${OTHER}/reminders`);
		});

		expect(screen.queryByRole('navigation', { name: 'Shrimp Hall' })).toBeNull();
		await screen.findByRole('navigation', { name: 'Rice Bowl' });
		expect(asked(fetchFn, `/api/servers/${OTHER}`)).toBe(1);
	});

	it('starts a page afresh when only its collection changes', async () => {
		vi.stubGlobal('EventSource', FakeEventSource);
		FakeEventSource.opened = [];
		window.history.replaceState(null, '', `/app/servers/${GUILD}/collections/7`);
		render(<App fetchFn={bot()} />);
		const first = FakeEventSource.opened.at(-1)!;

		act(() => {
			navigate(`/app/servers/${GUILD}/collections/8`);
		});

		expect(first.readyState).toBe(FakeEventSource.CLOSED);
		expect(FakeEventSource.opened.at(-1)!.url).toBe(`/api/servers/${GUILD}/collections/8/events`);
	});

	it("leaves links outside /app to the browser: logging in is the bot's", async () => {
		window.history.replaceState(null, '', '/app/');
		render(<App fetchFn={bot()} />);
		const login = await screen.findByRole('link', { name: 'Log in with Discord' });
		let opened = true;
		// Run after the app's own listener, and keep jsdom from trying to load the page.
		const look = (event: Event) => {
			opened = event.defaultPrevented;
			event.preventDefault();
		};
		window.addEventListener('click', look);

		fireEvent.click(login);
		window.removeEventListener('click', look);

		expect(opened).toBe(false);
	});
});
