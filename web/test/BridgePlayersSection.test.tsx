import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BridgePlayersSection } from '../src/BridgePlayersSection.tsx';
import type { BridgePlayers as Players } from '../src/bridgePlayers.ts';

const GUILD = '123456789012345678';
const BRIDGE = 'AbCdEfGhIjKlMnOpQr_-12';
const URL = `/api/servers/${GUILD}/minecraft/bridges/${BRIDGE}`;

function players(rest: Partial<Players> = {}): Players {
	return {
		id: BRIDGE,
		serverName: 'Survival',
		pictures: [],
		maxPictures: 100,
		generatedPictures: 10,
		links: [],
		...rest,
	};
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** A fetch giving each answer in turn, the last one from then on. */
function answering(...answers: (Response | Error)[]) {
	let call = 0;
	return vi.fn(() => {
		const answer = answers[Math.min(call++, answers.length - 1)]!;
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
	}) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const sent = (fetchFn: ReturnType<typeof vi.fn>, path: string) =>
	fetchFn.mock.calls
		.filter(([url]) => url === `${URL}${path}`)
		.map(([, init]) => JSON.parse((init as RequestInit).body as string) as Record<string, unknown>);

async function renderPlayers(fetchFn: typeof fetch) {
	render(<BridgePlayersSection guildId={GUILD} bridgeId={BRIDGE} fetchFn={fetchFn} />);
	await screen.findByRole('heading', { name: 'Pictures for players' });
}

const section = (name: string) => screen.getByRole('region', { name });

describe("a Minecraft server's players, on its page", () => {
	afterEach(() => {
		cleanup();
	});

	it('says when there are none of either, and offers each picture the helper takes', async () => {
		await renderPlayers(answering(json(200, players())));

		expect(within(section('Pictures for players')).getByText('None yet.')).toBeTruthy();
		expect(within(section('Linked players')).getByText('No one has linked a player yet.')).toBeTruthy();
		const values = [...(screen.getByLabelText(/^Their picture/) as HTMLSelectElement).options].map(
			(option) => option.value,
		);
		expect(values).toHaveLength(13);
		expect(values).toContain('generated:9');
		expect(values).not.toContain('generated:10');
		expect(values).not.toContain('discord');
	});

	it('lists the pictures set and each link with its member, names as text, never as markup', async () => {
		const answer = players({
			pictures: [
				{ name: 'Steve', picture: 'generated:3' },
				{ name: 'alex', picture: 'skin' },
			],
			links: [
				{
					name: 'Steve',
					member: { displayName: '<b>Stevie</b>', username: 'stevie_b' },
					linkedAt: Date.UTC(2026, 10, 25),
				},
				{ name: 'alex', member: { left: true, username: null }, linkedAt: 1 },
				{ name: 'Notch', member: null, linkedAt: 1 },
				{ name: 'jeb', member: { left: true, username: '<i>jeb</i>' }, linkedAt: 1 },
			],
		});
		await renderPlayers(answering(json(200, answer)));

		const pictures = within(section('Pictures for players'));
		expect(pictures.getByRole('row', { name: /^Steve Generated picture 4/ })).toBeTruthy();
		expect(pictures.getByRole('row', { name: /^alex Their skin's face/ })).toBeTruthy();
		const links = within(section('Linked players'));
		expect(links.getByText('<b>Stevie</b> (@stevie_b)')).toBeTruthy();
		expect(links.getByText('Has left the Discord server')).toBeTruthy();
		expect(links.getByText(/^Not named by Discord yet/)).toBeTruthy();
		expect(links.getByText('@<i>jeb</i>, who has left the Discord server')).toBeTruthy();
		expect(links.getByRole('button', { name: "Remove alex's link" })).toBeTruthy();
		expect(document.querySelector('b, i')).toBeNull();
		// No user ID is answered, so none can show.
		expect(links.queryByText(/\d{17}/)).toBeNull();
	});

	it("sets a player's picture, shows the players answered, and empties the name for the next", async () => {
		const saved = players({ pictures: [{ name: 'Steve', picture: 'none' }] });
		const fetchFn = answering(json(200, players()), json(200, saved));
		await renderPlayers(fetchFn);

		fireEvent.change(screen.getByLabelText(/^Player's Minecraft name/), { target: { value: ' Steve ' } });
		fireEvent.change(screen.getByLabelText(/^Their picture/), { target: { value: 'none' } });
		fireEvent.click(screen.getByRole('button', { name: 'Set their picture' }));

		expect(await screen.findByText(/^Saved\. Its helper applies it/)).toBeTruthy();
		expect(sent(fetchFn, '/pictures')).toEqual([{ name: ' Steve ', picture: 'none' }]);
		expect(screen.getByRole('row', { name: /^Steve None: the webhook's own picture/ })).toBeTruthy();
		expect((screen.getByLabelText(/^Player's Minecraft name/) as HTMLInputElement).value).toBe('');
	});

	it('says every field refused, keeping what was typed', async () => {
		const fetchFn = answering(json(200, players()), json(400, { error: 'refused', refused: ['name', 'limit'] }));
		await renderPlayers(fetchFn);

		fireEvent.change(screen.getByLabelText(/^Player's Minecraft name/), { target: { value: 'Steve-2' } });
		fireEvent.click(screen.getByRole('button', { name: 'Set their picture' }));

		const said = await screen.findByText(/^That picture wasn't saved\./);
		expect(said.textContent).toContain('1 to 16 letters');
		expect(said.textContent).toContain('at most 100 players');
		expect((screen.getByLabelText(/^Player's Minecraft name/) as HTMLInputElement).value).toBe('Steve-2');
	});

	it("removes a player's picture with an empty one", async () => {
		const fetchFn = answering(
			json(200, players({ pictures: [{ name: 'Steve', picture: 'skin' }] })),
			json(200, players()),
		);
		await renderPlayers(fetchFn);

		fireEvent.click(screen.getByRole('button', { name: "Remove Steve's picture" }));

		expect(await screen.findByText("Removed Steve's picture.")).toBeTruthy();
		expect(sent(fetchFn, '/pictures')).toEqual([{ name: 'Steve', picture: '' }]);
		expect(within(section('Pictures for players')).getByText('None yet.')).toBeTruthy();
	});

	it("removes a member's link by the player's name, holding other changes until it's answered", async () => {
		const linked = players({ links: [{ name: 'alex', member: { left: true, username: null }, linkedAt: 1 }] });
		let answer: (response: Response) => void = () => {};
		const fetchFn = vi.fn((url: string) =>
			url === `${URL}/links/remove`
				? new Promise<Response>((resolve) => (answer = resolve))
				: Promise.resolve(json(200, linked)),
		) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
		await renderPlayers(fetchFn);

		fireEvent.click(screen.getByRole('button', { name: "Remove alex's link" }));

		expect((screen.getByRole('button', { name: 'Set their picture' }) as HTMLButtonElement).disabled).toBe(true);
		answer(json(200, players()));
		expect(await screen.findByText("Removed alex's link.")).toBeTruthy();
		expect(sent(fetchFn, '/links/remove')).toEqual([{ name: 'alex' }]);
		expect(within(section('Linked players')).getByText('No one has linked a player yet.')).toBeTruthy();
		expect((screen.getByRole('button', { name: 'Set their picture' }) as HTMLButtonElement).disabled).toBe(false);
	});

	it('says when the bot didn’t answer a removal, keeping the list', async () => {
		const linked = players({ links: [{ name: 'alex', member: { left: true, username: null }, linkedAt: 1 }] });
		await renderPlayers(answering(json(200, linked), new Error('offline')));

		fireEvent.click(screen.getByRole('button', { name: "Remove alex's link" }));

		expect(await screen.findByText(/^The bot didn't answer/)).toBeTruthy();
		expect(screen.getByRole('button', { name: "Remove alex's link" })).toBeTruthy();
	});

	it('offers Try again when they didn’t load', async () => {
		const fetchFn = answering(new Error('offline'), json(200, players()));
		render(<BridgePlayersSection guildId={GUILD} bridgeId={BRIDGE} fetchFn={fetchFn} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		expect(await screen.findByRole('heading', { name: 'Pictures for players' })).toBeTruthy();
	});
});
