import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MinecraftAccountsPage } from '../src/MinecraftAccountsPage.tsx';
import type { AccountLink, Accounts } from '../src/minecraftAccounts.ts';

const GUILD = '123456789012345678';
const SURVIVAL = { id: 'b1', serverName: 'Survival' };
const CREATIVE = { id: 'b2', serverName: 'Creative' };

const STEVE: AccountLink = {
	bridgeId: 'b1',
	serverName: 'Survival',
	name: 'Steve',
	linkedAt: Date.UTC(2026, 10, 25),
	picture: 'default',
	serverPicture: null,
	previews: { skin: 'https://mc-heads.net/avatar/abc/128', generated: '/pictures/generated/3.png', server: null },
};
const DISCORD_PICTURE = 'https://cdn.discordapp.com/avatars/1/a.webp?size=128';

type Answer = { status: number; body: unknown } | 'down';
const ok = (body: unknown): Answer => ({ status: 200, body });

/** A fetch answering each path's requests with its answers in turn, the last from then on. */
function bot(answers: Record<string, Answer[]>) {
	const counts: Record<string, number> = {};
	return vi.fn<(url: string, init?: RequestInit) => Promise<Response>>((url) => {
		const key = url.split('/minecraft/accounts')[1] || 'load';
		const list = answers[key] ?? [];
		const answer = list[Math.min((counts[key] = (counts[key] ?? -1) + 1), list.length - 1)];
		if (answer === undefined || answer === 'down') return Promise.reject(new TypeError('Failed to fetch'));
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
}

const sent = (fetchFn: ReturnType<typeof bot>, path: string) =>
	fetchFn.mock.calls.filter(([url]) => url.endsWith(path)).map(([, init]) => JSON.parse(String(init?.body)) as unknown);

async function renderPage(fetchFn: ReturnType<typeof bot>) {
	render(<MinecraftAccountsPage guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
	await screen.findByRole('heading', { name: 'Link an account' });
}

const accounts = (links: AccountLink[], bridges = [SURVIVAL]): Accounts => ({
	bridges,
	links,
	discordPicture: DISCORD_PICTURE,
});

describe('My Minecraft accounts', () => {
	afterEach(() => {
		cleanup();
	});

	it('says there are none, and that there is nowhere to link without a Minecraft server', async () => {
		await renderPage(bot({ load: [ok(accounts([], []))] }));

		expect(screen.getByText("You haven't linked a Minecraft account here yet.")).toBeTruthy();
		expect(screen.getByText('This server has no Minecraft servers paired with the bot.')).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Get a code' })).toBeNull();
		expect(screen.queryByRole('heading', { name: 'Pictures in Discord' })).toBeNull();
	});

	it('lists each link with its server, when it was linked, its picture and an Unlink button, as text', async () => {
		await renderPage(bot({ load: [ok(accounts([{ ...STEVE, serverName: '<b>Survival</b>' }]))] }));

		const row = screen.getByRole('row', { name: /Steve/ });
		const cells = within(row)
			.getAllByRole('cell')
			.map((cell) => cell.textContent);
		expect(cells.slice(0, 2)).toEqual(['Steve', '<b>Survival</b>']);
		expect(cells[3]).toBe('The Minecraft server’s choice');
		expect(row.querySelector('time')?.getAttribute('dateTime')).toBe('2026-11-25T00:00:00.000Z');
		expect(row.querySelector('b')).toBeNull();
		expect(within(row).getByRole('button', { name: 'Unlink Steve on <b>Survival</b>' })).toBeTruthy();
	});

	it('names the one Minecraft server to link on, or offers a choice of several', async () => {
		await renderPage(bot({ load: [ok(accounts([]))] }));
		expect(screen.getByText('Survival').closest('p')?.textContent).toBe('On Survival');
		expect(screen.queryByRole('combobox')).toBeNull();
		cleanup();

		await renderPage(bot({ load: [ok(accounts([], [SURVIVAL, CREATIVE]))] }));
		const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Minecraft server' });
		expect([...select.options].map((option) => option.textContent)).toEqual(['Survival', 'Creative']);
	});

	describe('getting a code', () => {
		const CODE = { code: '123456', player: 'Steve', serverName: 'Creative', minutes: 10 };

		it('asks for a code on the chosen server and shows it, saying it is not shown again', async () => {
			const fetchFn = bot({ load: [ok(accounts([], [SURVIVAL, CREATIVE]))], '/code': [ok(CODE)] });
			await renderPage(fetchFn);

			fireEvent.change(screen.getByRole('combobox', { name: 'Minecraft server' }), { target: { value: 'b2' } });
			fireEvent.change(screen.getByRole('textbox', { name: 'Your Minecraft name' }), { target: { value: 'Steve' } });
			fireEvent.click(screen.getByRole('button', { name: 'Get a code' }));

			const notice = (await screen.findByText('!link 123456')).closest('p')!;
			expect(notice.textContent).toContain('in chat on Creative, logged in as Steve, within 10 minutes.');
			expect(notice.textContent).toContain("It isn't shown again once you leave this page.");
			expect(sent(fetchFn, '/code')).toEqual([{ bridge: 'b2', name: 'Steve' }]);
		});

		it.each([
			[{ status: 400, body: { error: 'name' } }, 'A Minecraft name is 1 to 16 letters'],
			[{ status: 400, body: { error: 'bridge' } }, 'no longer paired here'],
			[{ status: 429, body: { error: 'too-many-codes' } }, 'Wait a few minutes, then try again.'],
			['down' as const, "The bot didn't answer."],
		])('says why no code was given (%o), showing none', async (answer, words) => {
			await renderPage(bot({ load: [ok(accounts([]))], '/code': [answer] }));

			fireEvent.change(screen.getByRole('textbox', { name: 'Your Minecraft name' }), { target: { value: 'Steve' } });
			fireEvent.click(screen.getByRole('button', { name: 'Get a code' }));

			expect((await screen.findByText(new RegExp(words.replace(/[.']/g, '.')))).textContent).toContain(words);
			expect(screen.queryByText(/!link/)).toBeNull();
		});
	});

	it('unlinks a name and shows the accounts the bot answers', async () => {
		const fetchFn = bot({ load: [ok(accounts([STEVE]))], '/unlink': [ok(accounts([]))] });
		await renderPage(fetchFn);

		fireEvent.click(screen.getByRole('button', { name: 'Unlink Steve on Survival' }));

		expect(await screen.findByText("You haven't linked a Minecraft account here yet.")).toBeTruthy();
		expect(sent(fetchFn, '/unlink')).toEqual([{ bridge: 'b1', name: 'Steve' }]);
	});

	it('says so when unlinking fails, keeping the link listed', async () => {
		await renderPage(bot({ load: [ok(accounts([STEVE]))], '/unlink': ['down'] }));

		fireEvent.click(screen.getByRole('button', { name: 'Unlink Steve on Survival' }));

		expect(await screen.findByText(/The bot didn't answer/)).toBeTruthy();
		expect(screen.getByRole('row', { name: /Steve/ })).toBeTruthy();
	});

	describe('choosing a picture', () => {
		it("offers each linked name's choices, the saved one checked, and says what the server's choice gives", async () => {
			await renderPage(bot({ load: [ok(accounts([{ ...STEVE, serverPicture: 'none' }]))] }));

			const form = screen.getByRole('group', { name: 'Steve on Survival' });
			const radios = within(form).getAllByRole<HTMLInputElement>('radio');
			expect(radios.map((radio) => radio.closest('label')?.textContent?.trim())).toEqual([
				'Your Discord picture',
				'Your skin’s face (preview not loaded)',
				'A generated picture',
				'The Minecraft server’s choice (no picture (the webhook’s own))',
			]);
			expect(radios.filter((radio) => radio.checked).map((radio) => radio.value)).toEqual(['default']);
			// Nothing to save until the choice changes.
			expect(within(form).getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
		});

		it.each([
			[null, 'set in the Minecraft server’s own config'],
			['skin', 'your skin’s face'],
			['generated', 'a generated picture'],
			['generated:7', 'a generated picture'],
		])("words the server's choice %s as %s", async (serverPicture, words) => {
			await renderPage(bot({ load: [ok(accounts([{ ...STEVE, serverPicture }]))] }));

			expect(screen.getByText(`(${words})`, { exact: false })).toBeTruthy();
		});

		it("previews the member's Discord picture and the generated one, and loads nothing from mc-heads.net", async () => {
			await renderPage(bot({ load: [ok(accounts([STEVE]))] }));

			const sources = [...document.querySelectorAll('img')].map((img) => img.getAttribute('src'));
			expect(sources).toEqual([DISCORD_PICTURE, '/pictures/generated/3.png']);
			expect(screen.getByText(/They load from mc-heads.net/)).toBeTruthy();
		});

		it("shows skin previews, the server's choice included, only once asked, and hides them again", async () => {
			const skinDefault = {
				...STEVE,
				serverPicture: 'skin',
				previews: { ...STEVE.previews, server: 'https://mc-heads.net/avatar/abc/128' },
			};
			await renderPage(bot({ load: [ok(accounts([skinDefault]))] }));
			const skins = () =>
				[...document.querySelectorAll('img')].filter((img) =>
					img.getAttribute('src')?.startsWith('https://mc-heads.net/'),
				);
			expect(skins()).toEqual([]);
			expect(screen.getAllByText(/preview not loaded/)).toHaveLength(2);

			fireEvent.click(screen.getByRole('button', { name: 'Show skin previews' }));
			expect(skins()).toHaveLength(2);

			fireEvent.click(screen.getByRole('button', { name: 'Hide skin previews' }));
			expect(skins()).toEqual([]);
		});

		it("previews the server's choice when it is a generated picture", async () => {
			await renderPage(
				bot({
					load: [
						ok(
							accounts([
								{
									...STEVE,
									serverPicture: 'generated:7',
									previews: { ...STEVE.previews, server: '/pictures/generated/7.png' },
								},
							]),
						),
					],
				}),
			);

			const label = screen.getByRole('radio', { name: /The Minecraft server’s choice/ }).closest('label')!;
			expect(label.querySelector('img')?.getAttribute('src')).toBe('/pictures/generated/7.png');
		});

		it('saves the choice and says so', async () => {
			const fetchFn = bot({
				load: [ok(accounts([STEVE]))],
				'/picture': [ok(accounts([{ ...STEVE, picture: 'skin' }]))],
			});
			await renderPage(fetchFn);
			const form = screen.getByRole('group', { name: 'Steve on Survival' });

			fireEvent.click(within(form).getByRole('radio', { name: /^Your skin’s face/ }));
			fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

			expect(await screen.findByText('Saved.')).toBeTruthy();
			expect(sent(fetchFn, '/picture')).toEqual([{ bridge: 'b1', name: 'Steve', picture: 'skin' }]);
			expect(within(screen.getByRole('row', { name: /Steve/ })).getByText('Your skin’s face')).toBeTruthy();
		});

		it('lets nothing else change the links while a picture is being saved, as each answer is the whole list', async () => {
			let answer: (response: Response) => void = () => {};
			const pending = new Promise<Response>((resolve) => (answer = resolve));
			const alt = { ...STEVE, name: 'Alt' };
			const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>((url) =>
				url.endsWith('/picture') ? pending : Promise.resolve(new Response(JSON.stringify(accounts([STEVE, alt])))),
			);
			render(<MinecraftAccountsPage guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
			const steve = await screen.findByRole('group', { name: 'Steve on Survival' });
			const altForm = screen.getByRole('group', { name: 'Alt on Survival' });
			fireEvent.click(within(altForm).getByRole('radio', { name: 'Your Discord picture' }));

			fireEvent.click(within(steve).getByRole('radio', { name: /^Your skin’s face/ }));
			fireEvent.click(within(steve).getByRole('button', { name: 'Save' }));

			await vi.waitFor(() =>
				expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Unlink Steve on Survival' }).disabled).toBe(true),
			);
			expect(within(altForm).getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
			answer(new Response(JSON.stringify(accounts([{ ...STEVE, picture: 'skin' }, alt]))));
			await screen.findByText('Saved.');
			expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Unlink Steve on Survival' }).disabled).toBe(false);
			expect(within(altForm).getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(false);
		});

		it('says when the link is no longer theirs', async () => {
			await renderPage(bot({ load: [ok(accounts([STEVE]))], '/picture': [{ status: 400, body: { error: 'link' } }] }));
			const form = screen.getByRole('group', { name: 'Steve on Survival' });

			fireEvent.click(within(form).getByRole('radio', { name: 'Your Discord picture' }));
			fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

			expect(await screen.findByText('That Minecraft account isn’t linked to you here any more.')).toBeTruthy();
		});
	});

	it('offers to try again when the bot is unreachable, and loads again', async () => {
		const fetchFn = bot({ load: ['down', ok(accounts([STEVE]))] });
		render(<MinecraftAccountsPage guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		expect(await screen.findByRole('row', { name: /Steve/ })).toBeTruthy();
	});

	it('on a 404 says why and links the dashboard rather than trying again', async () => {
		render(
			<MinecraftAccountsPage
				guildId={GUILD}
				fetchFn={bot({ load: [{ status: 404, body: { error: 'not-found' } }] }) as unknown as typeof fetch}
			/>,
		);

		expect(await screen.findByText(/This page is for members of a server the bot is in/)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Go to the dashboard' }).getAttribute('href')).toBe('/app/');
	});
});
