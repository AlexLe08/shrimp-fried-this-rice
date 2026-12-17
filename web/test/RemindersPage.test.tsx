import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RemindersPage } from '../src/RemindersPage.tsx';
import type { Reminder, ServerReminders } from '../src/reminders.ts';

const GUILD = '123456789012345678';
const NOW = 1_000_000;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** A fetch giving each answer in turn, the last one from then on. */
function answering(...answers: (Response | Error)[]) {
	let call = 0;
	return vi.fn(() => {
		const answer = answers[Math.min(call++, answers.length - 1)]!;
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
	}) as unknown as typeof fetch;
}

function reminder(label: string, rest: Partial<Reminder> = {}): Reminder {
	return {
		label,
		channel: { id: 'c1', name: 'general' },
		intervalMinutes: 60,
		message: `${label} message`,
		embed: true,
		state: { kind: 'due' },
		...rest,
	};
}

const answer = (reminders: Reminder[], rest: Partial<ServerReminders> = {}) =>
	json(200, { masterEnabled: true, max: 20, now: NOW, reminders, ...rest });

async function renderPage(fetchFn: typeof fetch) {
	render(<RemindersPage guildId={GUILD} fetchFn={fetchFn} />);
	await screen.findByText(/of 20\./);
}

describe('the reminders page', () => {
	afterEach(() => {
		cleanup();
	});

	it('says there are none yet, and how to add one', async () => {
		await renderPage(answering(answer([])));

		expect(screen.getByText(/Reminders are on for this server\. 0 reminders of 20\./)).toBeTruthy();
		expect(screen.getByText(/No reminders yet\. Use/).textContent).toBe(
			'No reminders yet. Use /reminder create in Discord to add one.',
		);
	});

	it("shows a reminder's label, channel, interval, format and message, and when it is next sent", async () => {
		const at = NOW + 120 * 60_000;
		await renderPage(
			answering(answer([reminder('water', { intervalMinutes: 120, state: { kind: 'scheduled', at } })])),
		);

		const section = screen.getByRole('region', { name: 'water' });
		expect(section.textContent).toContain('Every 2 hours in #general, set to an embed.');
		expect(section.querySelector('blockquote')?.textContent).toBe('water message');
		const time = section.querySelector('time');
		expect(time?.closest('p')?.textContent).toBe('Next in 2 hours.');
		expect(time?.getAttribute('dateTime')).toBe(new Date(at).toISOString());
		// The exact time in the viewer's own zone, which jsdom's locale words.
		expect(time?.getAttribute('title')).toBe(
			new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
		);
		expect(screen.getByText(/1 reminder of 20\./)).toBeTruthy();
	});

	it('shows due, disabled and snoozed reminders, and plain-text ones', async () => {
		await renderPage(
			answering(
				answer([
					reminder('due', { intervalMinutes: 90, embed: false }),
					reminder('off', { state: { kind: 'disabled' } }),
					reminder('nap', { state: { kind: 'snoozed', at: NOW + 30 * 60_000 } }),
				]),
			),
		);

		const due = screen.getByRole('region', { name: 'due' }).textContent;
		expect(due).toContain('Every 90 minutes in #general, set to plain text.');
		expect(due).toContain('Due on the next check.');
		expect(screen.getByRole('region', { name: 'off' }).textContent).toContain('Disabled.');
		expect(screen.getByRole('region', { name: 'nap' }).textContent).toContain('Snoozed, next in 30 minutes.');
	});

	it("words times from the bot's clock, not the browser's", async () => {
		await renderPage(
			answering(answer([reminder('water', { state: { kind: 'scheduled', at: NOW + 5 * 60_000 } })], { now: NOW })),
		);

		// Date.now() is decades past NOW, which would make it overdue.
		expect(screen.getByRole('region', { name: 'water' }).textContent).toContain('Next in 5 minutes.');
	});

	it("shows every reminder as paused when the server's master toggle is off", async () => {
		await renderPage(answering(answer([reminder('water', { state: { kind: 'paused' } })], { masterEnabled: false })));

		expect(
			screen.getByText(/Reminders are off for this server \(\/reminder master\), so none are sent\./),
		).toBeTruthy();
		expect(screen.getByRole('region', { name: 'water' }).textContent).toContain(
			"Paused: this server's reminders are off.",
		);
	});

	it("names a channel the bot can't see by its id", async () => {
		await renderPage(answering(answer([reminder('water', { channel: { id: 'c1', name: null } })])));

		expect(screen.getByText(/in a channel the bot can't see \(ID c1\)/)).toBeTruthy();
	});

	it('shows labels, messages and channel names as text, never as markup', async () => {
		await renderPage(answering(answer([reminder('<b>label</b>', { channel: { id: 'c1', name: '<i>chan</i>' } })])));

		const section = screen.getByRole('region', { name: '<b>label</b>' });
		expect(section.textContent).toContain('#<i>chan</i>');
		expect(section.querySelector('b, i')).toBeNull();
	});

	it('offers to try again when the bot is unreachable, and loads again', async () => {
		const fetchFn = answering(new TypeError('Failed to fetch'), answer([reminder('water')]));
		render(<RemindersPage guildId={GUILD} fetchFn={fetchFn} />);

		fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

		expect(await screen.findByRole('region', { name: 'water' })).toBeTruthy();
	});

	it.each([
		[401, 'signed-out', "You're signed out."],
		[404, 'not-found', "This page is for a server's admins"],
	])('on a %i says why and links the dashboard rather than trying again', async (status, error, words) => {
		render(<RemindersPage guildId={GUILD} fetchFn={answering(json(status, { error }))} />);

		expect((await screen.findByText(new RegExp(words.replace(/[.']/g, '.')))).textContent).toContain(words);
		expect(screen.getByRole('link', { name: 'Go to the dashboard' }).getAttribute('href')).toBe('/app/');
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
	});
});
