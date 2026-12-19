import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MinecraftServersPage } from '../src/MinecraftServersPage.tsx';
import type { Bridge, MinecraftServers } from '../src/minecraftServers.ts';

const GUILD = '123456789012345678';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** A fetch giving each answer in turn, the last one from then on. */
function answering(...answers: (Response | Error)[]) {
	let call = 0;
	return vi.fn(() => {
		const answer = answers[Math.min(call++, answers.length - 1)]!;
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
	}) as unknown as typeof fetch;
}

let ids = 0;
function bridge(serverName: string, rest: Partial<Bridge> = {}): Bridge {
	return {
		id: `bridge${String(ids++).padStart(16, '0')}`,
		serverName,
		chat: { id: 'c1', name: 'mc-chat' },
		alerts: { id: 'c2', name: 'mc-alerts' },
		announced: false,
		state: null,
		...rest,
	};
}

const answer = (bridges: Bridge[], rest: Partial<MinecraftServers> = {}) =>
	json(200, { max: 10, adminRoles: [], bridges, ...rest });

async function renderPage(fetchFn: typeof fetch) {
	render(<MinecraftServersPage guildId={GUILD} fetchFn={fetchFn} />);
	await screen.findByText(/paired with this Discord server\./);
}

const addLink = () => screen.queryByRole('link', { name: 'Add a Minecraft server' });

describe('the Minecraft servers page', () => {
	afterEach(() => {
		cleanup();
	});

	it('says none are paired yet, who manages them, and links adding one', async () => {
		await renderPage(answering(answer([])));

		expect(screen.getByText('0 Minecraft servers of 10 paired with this Discord server.')).toBeTruthy();
		expect(screen.getByText('No Minecraft servers paired yet.')).toBeTruthy();
		expect(screen.getByText(/The server's admins manage them: its owner, Administrators\./)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Server settings' }).getAttribute('href')).toBe(
			`/app/servers/${GUILD}/settings`,
		);
		expect(addLink()?.getAttribute('href')).toBe(`/app/servers/${GUILD}/minecraft/new`);
	});

	it('names the admin roles the server has', async () => {
		await renderPage(
			answering(
				answer([], {
					adminRoles: [
						{ id: 'r1', name: 'Minecraft' },
						{ id: 'r2', name: 'Mods' },
					],
				}),
			),
		);

		expect(screen.getByText(/its owner, Administrators, and members with @Minecraft, @Mods\./)).toBeTruthy();
	});

	it("shows each bridge's name, state and channels, and whether its chat goes into the game", async () => {
		await renderPage(
			answering(
				answer([
					bridge('Survival'),
					bridge('Creative', { announced: true, state: { up: true, players: ['Alex'], chat: null } }),
				]),
			),
		);

		expect(screen.getByText('2 Minecraft servers of 10 paired with this Discord server.')).toBeTruthy();
		const survival = screen.getByRole('region', { name: 'Survival' }).textContent;
		expect(survival).toContain('Its state is unknown');
		expect(survival).toContain('Chat in #mc-chat, alerts in #mc-alerts.');
		expect(survival).toContain("Messages posted in its chat channel don't go into the game yet");
		const creative = screen.getByRole('region', { name: 'Creative' }).textContent;
		expect(creative).toContain('The server is up, with 1 player on: Alex.');
		expect(creative).toContain('Messages posted in its chat channel go into the game.');
	});

	it("links each bridge's settings in /app, and its players, regenerate and remove pages, still the bot's own", async () => {
		const survival = bridge('Survival');
		await renderPage(answering(answer([survival])));

		const base = `/servers/${GUILD}/minecraft/bridges/${survival.id}`;
		expect(screen.getByRole('link', { name: 'Change its settings' }).getAttribute('href')).toBe(`/app${base}`);
		expect(screen.getByRole('link', { name: "Players' pictures and linked players" }).getAttribute('href')).toBe(base);
		expect(screen.getByRole('link', { name: 'Regenerate its config' }).getAttribute('href')).toBe(`${base}/regenerate`);
		expect(screen.getByRole('link', { name: 'Remove it' }).getAttribute('href')).toBe(`${base}/remove`);
	});

	it("links adding one only until the server's limit", async () => {
		await renderPage(answering(answer([bridge('A'), bridge('B')], { max: 2 })));

		expect(addLink()).toBeNull();
	});

	it("names a channel the bot can't see by its id", async () => {
		await renderPage(answering(answer([bridge('Survival', { chat: { id: 'c1', name: null } })])));

		expect(screen.getByText(/Chat in a channel the bot can't see \(ID c1\)/)).toBeTruthy();
	});

	it('shows names as text, never as markup', async () => {
		await renderPage(
			answering(
				answer([bridge('<b>Survival</b>', { chat: { id: 'c1', name: '<i>chan</i>' } })], {
					adminRoles: [{ id: 'r1', name: '<u>role</u>' }],
				}),
			),
		);

		const section = screen.getByRole('region', { name: '<b>Survival</b>' });
		expect(section.textContent).toContain('#<i>chan</i>');
		expect(screen.getByText(/@<u>role<\/u>/)).toBeTruthy();
		expect(document.querySelector('b, i, u')).toBeNull();
	});

	it('offers to try again when the bot is unreachable, and loads again', async () => {
		const fetchFn = answering(new TypeError('Failed to fetch'), answer([bridge('Survival')]));
		render(<MinecraftServersPage guildId={GUILD} fetchFn={fetchFn} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		expect(await screen.findByRole('region', { name: 'Survival' })).toBeTruthy();
	});

	it.each([
		[401, 'signed-out', "You're signed out."],
		[404, 'not-found', "This page is for a server's admins"],
	])('on a %i says why and links the dashboard rather than trying again', async (status, error, words) => {
		render(<MinecraftServersPage guildId={GUILD} fetchFn={answering(json(status, { error }))} />);

		expect((await screen.findByText(new RegExp(words.replace(/[.']/g, '.')))).textContent).toContain(words);
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
		expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toBeTruthy();
	});
});
