import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RemindersSection } from '../src/RemindersSection.tsx';

const GUILD = '123456789012345678';

type Answer = { status: number; body: unknown };

/** A fetch answering GETs with `get` and POSTs each with `posts` in turn, the last from then on. */
function bot(get: Answer, posts: Answer[] = []) {
	let count = 0;
	return vi.fn((_url: string, init?: RequestInit) => {
		const answer = init?.method === 'POST' ? posts[Math.min(count++, posts.length - 1)]! : get;
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
}

function renderSection(fetchFn: ReturnType<typeof bot>) {
	render(<RemindersSection guildId={GUILD} fetchFn={fetchFn as unknown as typeof fetch} />);
}

describe("the reminders' switch on the settings page (decision 0030)", () => {
	afterEach(() => {
		cleanup();
	});

	it('says the reminders are on, and turns them off', async () => {
		const fetchFn = bot({ status: 200, body: { enabled: true } }, [{ status: 200, body: { enabled: false } }]);
		renderSection(fetchFn);

		fireEvent.click(await screen.findByRole('button', { name: 'Turn all reminders off' }));

		expect(await screen.findByText('Saved.')).toBeTruthy();
		expect(screen.getByText(/reminders are off/)).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Turn reminders back on' })).toBeTruthy();
		expect(fetchFn).toHaveBeenLastCalledWith(`/api/servers/${GUILD}/settings/reminders`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"enabled":false}',
		});
	});

	it('keeps the switch as it was when the bot refuses, saying why', async () => {
		renderSection(bot({ status: 200, body: { enabled: false } }, [{ status: 404, body: { error: 'not-found' } }]));

		fireEvent.click(await screen.findByRole('button', { name: 'Turn reminders back on' }));

		expect(await screen.findByText(/couldn't check you're still an admin/)).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Turn reminders back on' })).toBeTruthy();
	});

	it('says why it could not load', async () => {
		renderSection(bot({ status: 429, body: { error: 'too-many-requests' } }));

		expect(await screen.findByText('Too many requests. Wait a minute, then try again.')).toBeTruthy();
		expect(screen.queryByRole('button')).toBeNull();
	});
});
