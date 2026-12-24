import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LodestoneSection } from '../src/LodestoneSection.tsx';
import { CATEGORIES, type LodestoneSection as Section, type NewsSubscription } from '../src/lodestone.ts';
import { FakeEventSource } from './fakeEventSource.ts';

const GUILD = '123456789012345678';
const URL = `/api/servers/${GUILD}/ffxiv/lodestone`;

const EVENTS_OFF: Section['events'] = {
	on: false,
	kinds: ['all-worlds'],
	dataCenter: null,
	offered: true,
	botCanCreate: true,
	allKinds: ['all-worlds', 'data-center', 'lodestone', 'companion', 'mog-station', 'other'],
	dataCenters: ['Aether', 'Primal'],
};

function section(subscriptions: Partial<Record<string, NewsSubscription>> = {}, rest: Partial<Section> = {}): Section {
	return {
		canEdit: true,
		locale: 'na',
		locales: ['na', 'eu', 'fr', 'de', 'jp'],
		moderatorsSee: false,
		categories: CATEGORIES.map((category) => ({ category, subscription: subscriptions[category] ?? null })),
		channels: [
			{ id: '1', name: 'news', botMissing: [] },
			{ id: '2', name: 'plain', botMissing: ['EmbedLinks'] },
		],
		roles: [
			{ id: '9', name: 'Officers', mentionable: true },
			{ id: '8', name: 'Quiet', mentionable: false },
		],
		events: EVENTS_OFF,
		announcements: { mode: 'manual', modes: ['off', 'manual', 'auto'], offered: true },
		...rest,
	};
}

const inNews = (rest: Partial<NewsSubscription> = {}): NewsSubscription => ({
	channel: { state: 'set', id: '1', name: 'news', botMissing: [] },
	mentionRole: null,
	botCanPing: true,
	paused: null,
	...rest,
});

type Answer = { status: number; body: unknown };

/**
 * The section, with a fetch answering its first GET with `first` and its
 * POSTs with `posts` in turn, the last from then on; once the GET's answer is
 * in (and the stream open, unless it was refused).
 */
async function renderSection(posts: Answer[] = [], first: Answer = { status: 200, body: section() }) {
	let count = 0;
	const fetchFn = vi.fn((_url: string, init?: RequestInit) => {
		const answer =
			init?.method === 'POST' ? (posts[Math.min(count++, posts.length - 1)] ?? { status: 500, body: {} }) : first;
		return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
	});
	render(
		<LodestoneSection
			guildId={GUILD}
			fetchFn={fetchFn as unknown as typeof fetch}
			EventSourceImpl={FakeEventSource as unknown as typeof EventSource}
		/>,
	);
	await act(async () => {});
	return { fetchFn };
}

const stream = () => FakeEventSource.opened.at(-1)!;
const send = (data: unknown) => act(() => stream().send('page', data));
const group = (name: string) => screen.getByRole('group', { name });
const bodyOf = (fetchFn: Awaited<ReturnType<typeof renderSection>>['fetchFn']) =>
	JSON.parse(fetchFn.mock.calls.at(-1)![1]!.body as string) as unknown;

beforeEach(() => {
	FakeEventSource.opened = [];
});

afterEach(() => {
	cleanup();
});

describe('Lodestone news on the FFXIV page (decision 0030)', () => {
	it('asks for the section once, shows it, then keeps it live from its stream', async () => {
		const { fetchFn } = await renderSection([], { status: 200, body: section({ topics: inNews() }) });

		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
		expect(within(group('Topics')).getByText('Posts go to #news.')).toBeTruthy();
		expect(stream().url).toBe(`${URL}/events`);
	});

	it('shows nothing while it loads, and nothing to a moderator the bot answers 404, opening no stream', async () => {
		let answer!: (response: Response) => void;
		const fetchFn = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
		render(
			<LodestoneSection
				guildId={GUILD}
				fetchFn={fetchFn as unknown as typeof fetch}
				EventSourceImpl={FakeEventSource as unknown as typeof EventSource}
			/>,
		);
		expect(screen.queryByRole('heading', { name: 'Lodestone news' })).toBeNull();

		await act(async () => answer(new Response('{"error":"not-found"}', { status: 404 })));

		expect(screen.queryByRole('heading', { name: 'Lodestone news' })).toBeNull();
		expect(FakeEventSource.opened).toEqual([]);
	});

	it('says the rate limit plainly for a save, and names the test post’s own for a test', async () => {
		await renderSection([{ status: 429, body: { error: 'too-many-requests' } }]);
		await send(section({ topics: inNews() }));

		fireEvent.change(within(group('Topics')).getByRole('combobox', { name: 'Channel' }), { target: { value: '' } });
		fireEvent.click(within(group('Topics')).getByRole('button', { name: 'Save Topics' }));
		expect(await within(group('Topics')).findByText('Too many requests. Wait a minute, then try again.')).toBeTruthy();

		fireEvent.click(within(group('Topics')).getByRole('button', { name: 'Send a test post' }));
		expect(
			await within(group('Topics')).findByText('One test post a category a minute: wait a minute, then try again.'),
		).toBeTruthy();
	});

	it("says why a category in a channel the admin can see but not send in can't be changed here", async () => {
		await renderSection();
		await send(section({ status: inNews({ channel: { state: 'set', id: '5', name: 'rules', botMissing: [] } }) }));

		expect(
			within(group('Status')).getByText(
				"You can't send messages in #rules, so you can't change it or test it here: choose another channel, or Off.",
			),
		).toBeTruthy();
		expect(within(group('Status')).getByRole<HTMLSelectElement>('combobox', { name: 'Channel' }).value).toBe('keep');
	});

	it('drops a draft whose channel has left the list, showing what is saved', async () => {
		await renderSection();
		await send(section({ topics: inNews() }));
		fireEvent.change(within(group('Topics')).getByRole('combobox', { name: 'Channel' }), { target: { value: '2' } });

		await send(section({ topics: inNews() }, { channels: [{ id: '1', name: 'news', botMissing: [] }] }));

		expect(within(group('Topics')).getByRole<HTMLSelectElement>('combobox', { name: 'Channel' }).value).toBe('1');
		expect(within(group('Topics')).getByRole<HTMLButtonElement>('button', { name: 'Save Topics' }).disabled).toBe(true);
	});

	it('turns a category on with its channel and role, saying so, and shows the answer', async () => {
		const saved = section({ topics: inNews({ mentionRole: { id: '9', name: 'Officers' } }) });
		const { fetchFn } = await renderSection([{ status: 200, body: saved }]);
		await send(section());
		const topics = group('Topics');
		expect(within(topics).getByText('Off.')).toBeTruthy();
		const save = within(topics).getByRole<HTMLButtonElement>('button', { name: 'Save Topics' });
		expect(save.disabled).toBe(true);
		expect(within(topics).queryByRole('button', { name: 'Send a test post' })).toBeNull();

		fireEvent.change(within(topics).getByRole('combobox', { name: 'Channel' }), { target: { value: '1' } });
		fireEvent.change(within(topics).getByRole('combobox', { name: 'Ping' }), { target: { value: '9' } });
		fireEvent.click(save);

		expect(await within(group('Topics')).findByText('Saved Topics.')).toBeTruthy();
		expect(within(group('Topics')).getByText('Posts go to #news, pinging @Officers.')).toBeTruthy();
		expect(fetchFn.mock.calls.at(-1)![0]).toBe(`${URL}/categories`);
		expect(bodyOf(fetchFn)).toEqual({ category: 'topics', channelId: '1', mentionRoleId: '9' });
	});

	it('turns a category off, sending no role', async () => {
		const { fetchFn } = await renderSection([{ status: 200, body: section() }]);
		await send(section({ notices: inNews({ mentionRole: { id: '9', name: 'Officers' } }) }));

		fireEvent.change(within(group('Notices')).getByRole('combobox', { name: 'Channel' }), { target: { value: '' } });
		fireEvent.click(within(group('Notices')).getByRole('button', { name: 'Save Notices' }));

		expect(await within(group('Notices')).findByText('Turned off Notices.')).toBeTruthy();
		expect(bodyOf(fetchFn)).toEqual({ category: 'notices', channelId: null, mentionRoleId: null });
	});

	it('says what the bot lacks, why a category was paused, and lets it be saved as it is to resume', async () => {
		await renderSection([{ status: 200, body: section({ maintenance: inNews() }) }]);
		await send(
			section({
				maintenance: inNews({
					channel: { state: 'set', id: '2', name: 'plain', botMissing: ['EmbedLinks'] },
					paused: 'missing-permissions',
				}),
			}),
		);
		const maintenance = group('Maintenance');

		expect(within(maintenance).getByText('The bot lacks Embed Links in #plain: give it in Discord.')).toBeTruthy();
		expect(within(maintenance).getByText(/^Paused: Discord refused a post for a missing permission/)).toBeTruthy();
		const save = within(maintenance).getByRole<HTMLButtonElement>('button', { name: 'Save Maintenance' });
		expect(save.disabled).toBe(false);
		fireEvent.click(save);
		expect(await within(group('Maintenance')).findByText('Saved Maintenance.')).toBeTruthy();
	});

	it("keeps a category in a channel the admin can't see until they choose another or Off", async () => {
		await renderSection();
		await send(section({ updates: inNews({ channel: { state: 'hidden' } }) }));
		const updates = group('Updates');

		expect(
			within(updates).getByText("Posts go to a channel you can't see. Choosing one here replaces it."),
		).toBeTruthy();
		expect(within(updates).getByRole<HTMLSelectElement>('combobox', { name: 'Channel' }).value).toBe('keep');
		expect(within(updates).getByRole<HTMLButtonElement>('button', { name: 'Save Updates' }).disabled).toBe(true);

		fireEvent.change(within(updates).getByRole('combobox', { name: 'Channel' }), { target: { value: '' } });
		expect(within(updates).getByRole<HTMLButtonElement>('button', { name: 'Save Updates' }).disabled).toBe(false);
	});

	it("says a refused save's problem beside its category", async () => {
		await renderSection([{ status: 400, body: { error: 'role-not-pingable' } }]);
		await send(section());
		const topics = group('Topics');

		fireEvent.change(within(topics).getByRole('combobox', { name: 'Channel' }), { target: { value: '1' } });
		fireEvent.change(within(topics).getByRole('combobox', { name: 'Ping' }), { target: { value: '8' } });
		fireEvent.click(within(topics).getByRole('button', { name: 'Save Topics' }));

		expect(await within(group('Topics')).findByText(/^No one may mention that role/)).toBeTruthy();
		// The choice stays, to change.
		expect(within(group('Topics')).getByRole<HTMLSelectElement>('combobox', { name: 'Ping' }).value).toBe('8');
	});

	it('sends a test post of a category that is on, and says when it has nothing to send', async () => {
		const { fetchFn } = await renderSection([
			{ status: 200, body: { sent: true, ...section({ topics: inNews() }) } },
			{ status: 409, body: { error: 'no-news-yet' } },
		]);
		await send(section({ topics: inNews() }));
		const test = () => within(group('Topics')).getByRole('button', { name: 'Send a test post' });

		fireEvent.click(test());
		expect(await within(group('Topics')).findByText('Sent the newest Topics post.')).toBeTruthy();
		expect(fetchFn.mock.calls.at(-1)![0]).toBe(`${URL}/test`);
		expect(bodyOf(fetchFn)).toEqual({ category: 'topics' });

		fireEvent.click(test());
		expect(await within(group('Topics')).findByText(/^The bot has no post of that category to send yet/)).toBeTruthy();
	});

	it('saves the region and the moderators’ toggle together', async () => {
		const { fetchFn } = await renderSection([
			{ status: 200, body: section({}, { locale: 'eu', moderatorsSee: true }) },
		]);
		await send(section());
		const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save region' });
		expect(save.disabled).toBe(true);

		fireEvent.change(screen.getByRole('combobox', { name: 'Region' }), { target: { value: 'eu' } });
		fireEvent.click(screen.getByRole('checkbox', { name: "Let the server's moderators see this section, read-only" }));
		fireEvent.click(save);

		expect(await screen.findByText('Saved.')).toBeTruthy();
		expect(bodyOf(fetchFn)).toEqual({ locale: 'eu', moderatorsSee: true });
		expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Region' }).value).toBe('eu');
	});

	it('shows a moderator the section read-only, with no controls', async () => {
		await renderSection();
		await send(
			section(
				{ topics: inNews({ mentionRole: { id: '9', name: 'Officers' } }) },
				{ canEdit: false, moderatorsSee: true, locale: 'de', channels: [], roles: [] },
			),
		);

		expect(screen.getByText("The server's admins set this up; you see it read-only.")).toBeTruthy();
		expect(screen.getByText('Region: Deutsch.')).toBeTruthy();
		expect(within(group('Topics')).getByText('Posts go to #news, pinging @Officers.')).toBeTruthy();
		expect(screen.queryByRole('combobox')).toBeNull();
		// The only button is the heading that collapses the section, which changes nothing.
		expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: 'Lodestone news' })]);
	});

	it('shows a pause the bot makes while the page is open', async () => {
		await renderSection();
		await send(section({ status: inNews() }));
		expect(within(group('Status')).queryByText(/^Paused/)).toBeNull();

		await send(section({ status: inNews({ paused: 'channel-gone' }) }));

		expect(within(group('Status')).getByText(/^Paused: its channel was deleted/)).toBeTruthy();
	});

	it('names each group by its legend alone, so a screen reader says the name once', async () => {
		await renderSection();
		await send(section());

		const groups = screen.getAllByRole('group');
		expect(groups.length).toBeGreaterThan(0);
		for (const fieldset of groups.filter((group) => group.tagName === 'FIELDSET')) {
			expect(fieldset.hasAttribute('aria-labelledby')).toBe(false);
			expect(fieldset.querySelector('legend')?.textContent).toBeTruthy();
		}
		expect(group('Maintenance events')).toBeTruthy();
	});

	it("shows nothing to a moderator the bot answers 404, or whose leave is taken back while it's open", async () => {
		await renderSection();
		await send(section({}, { canEdit: false, channels: [], roles: [] }));
		expect(screen.getByRole('heading', { name: 'Lodestone news' })).toBeTruthy();

		act(() => stream().send('end', { reason: 'not-found' }));

		expect(screen.queryByRole('heading', { name: 'Lodestone news' })).toBeNull();
	});

	it("says it has stopped, rather than show nothing, when the bot's data is one it can't show", async () => {
		await renderSection([], { status: 200, body: { categories: 'none' } });

		await send({ categories: 'none' });

		expect(screen.getByRole('heading', { name: 'Lodestone news' })).toBeTruthy();
		expect(screen.getByText(/can't show what the bot sent, so it has stopped updating/)).toBeTruthy();
	});

	describe('maintenance events (C3)', () => {
		const events = () => group('Maintenance events');

		it('turns them on for the kinds ticked and the data center chosen, saving them whole', async () => {
			const saved = section(
				{},
				{ events: { ...EVENTS_OFF, on: true, kinds: ['all-worlds', 'data-center'], dataCenter: 'Aether' } },
			);
			const { fetchFn } = await renderSection([{ status: 200, body: saved }]);
			await send(section());
			const save = within(events()).getByRole<HTMLButtonElement>('button', { name: 'Save events' });
			expect(save.disabled).toBe(true);

			fireEvent.click(within(events()).getByRole('checkbox', { name: 'Make Discord events for maintenance' }));
			fireEvent.click(within(events()).getByRole('checkbox', { name: 'Your data center, its emergencies too' }));
			expect(save.disabled).toBe(true);
			expect(within(events()).getByText('Choose your data center to tick its kind.')).toBeTruthy();
			fireEvent.change(within(events()).getByRole('combobox', { name: 'Your data center' }), {
				target: { value: 'Aether' },
			});
			fireEvent.click(save);

			expect(await within(events()).findByText('Saved.')).toBeTruthy();
			expect(fetchFn.mock.calls.at(-1)![0]).toBe(`${URL}/events`);
			expect(bodyOf(fetchFn)).toEqual({ on: true, kinds: ['all-worlds', 'data-center'], dataCenter: 'Aether' });
		});

		it("says when the region has no times, the bot lacks Create Events, or Maintenance isn't on", async () => {
			await renderSection();
			await send(section({}, { events: { ...EVENTS_OFF, on: true, offered: false, botCanCreate: false } }));

			expect(within(events()).getByText(/^Events aren't made in this region/)).toBeTruthy();
			expect(within(events()).getByText(/^The bot lacks Create Events/)).toBeTruthy();
			expect(within(events()).getByText(/turn on Maintenance above too\.$/)).toBeTruthy();

			await send(section({ maintenance: inNews() }, { events: { ...EVENTS_OFF, on: true } }));
			expect(within(events()).queryByText(/turn on Maintenance above too/)).toBeNull();
			expect(within(events()).queryByText(/^The bot lacks Create Events/)).toBeNull();
		});

		it("keeps the kinds out of reach while events are off, and won't save them on with none ticked", async () => {
			await renderSection();
			await send(section());
			const kinds = within(events()).getByRole<HTMLFieldSetElement>('group', { name: 'For these kinds' });
			expect(kinds.disabled).toBe(true);

			fireEvent.click(within(events()).getByRole('checkbox', { name: 'Make Discord events for maintenance' }));
			expect(kinds.disabled).toBe(false);
			fireEvent.click(
				within(events()).getByRole('checkbox', { name: 'All Worlds, and emergencies naming no data center' }),
			);

			expect(within(events()).getByText('Tick at least one kind, or turn events off.')).toBeTruthy();
			expect(within(events()).getByRole<HTMLButtonElement>('button', { name: 'Save events' }).disabled).toBe(true);
		});

		it('says a refused save beside the events, and warns of Create Events only once they are on', async () => {
			await renderSection([{ status: 404, body: { error: 'not-found' } }]);
			await send(section({}, { events: { ...EVENTS_OFF, botCanCreate: false } }));
			expect(within(events()).queryByText(/^The bot lacks Create Events/)).toBeNull();

			fireEvent.click(within(events()).getByRole('checkbox', { name: 'Make Discord events for maintenance' }));
			fireEvent.click(within(events()).getByRole('button', { name: 'Save events' }));

			expect(await within(events()).findByText(/^The bot couldn't check your permissions/)).toBeTruthy();
		});

		it('says a paused Maintenance makes no events', async () => {
			await renderSection();
			await send(section({ maintenance: inNews({ paused: 'channel-gone' }) }, { events: { ...EVENTS_OFF, on: true } }));
			expect(within(events()).getByText(/turn on Maintenance above too\.$/)).toBeTruthy();
		});

		it('shows a moderator what is on, with no controls', async () => {
			await renderSection();
			await send(
				section(
					{},
					{
						canEdit: false,
						channels: [],
						roles: [],
						events: { ...EVENTS_OFF, on: true, kinds: ['all-worlds', 'data-center'], dataCenter: 'Primal' },
					},
				),
			);

			expect(
				within(events()).getByText(
					'On, for: All Worlds, and emergencies naming no data center; the Primal data center.',
				),
			).toBeTruthy();
			expect(within(events()).queryByRole('checkbox')).toBeNull();
		});

		it('tells a moderator when events are off, or on for no kind', async () => {
			await renderSection();
			await send(section({}, { canEdit: false, channels: [], roles: [] }));
			expect(within(events()).getByText('Off.')).toBeTruthy();

			await send(
				section({}, { canEdit: false, channels: [], roles: [], events: { ...EVENTS_OFF, on: true, kinds: [] } }),
			);
			expect(within(events()).getByText('On, but for no kind of maintenance, so none gets an event.')).toBeTruthy();
		});
	});

	describe('events from announcements (C4 and C5)', () => {
		const part = () => group('Events from announcements');
		const MODES = ['off', 'manual', 'auto'];
		const choice = (name: RegExp) => within(part()).getByRole<HTMLInputElement>('radio', { name });
		const OFF = /^Off: post them as news/;
		const BUTTON = /^Create event button: a member types the times/;
		const AUTO = /^Automatic: the bot makes the event/;
		const save = () =>
			within(part()).getByRole<HTMLButtonElement>('button', { name: 'Save events from announcements' });

		it('chooses Automatic, saving the mode, from the button', async () => {
			const { fetchFn } = await renderSection([
				{ status: 200, body: section({}, { announcements: { mode: 'auto', modes: MODES, offered: true } }) },
			]);
			await send(section({ topics: inNews() }));
			expect(choice(BUTTON).checked).toBe(true);
			expect(save().disabled).toBe(true);

			fireEvent.click(choice(AUTO));
			fireEvent.click(save());

			expect(await within(part()).findByText('Saved.')).toBeTruthy();
			expect(fetchFn.mock.calls.at(-1)![0]).toBe(`${URL}/announcements`);
			expect(bodyOf(fetchFn)).toEqual({ mode: 'auto' });
			expect(choice(AUTO).checked).toBe(true);
		});

		it('turns them off, and says a refused save beside it', async () => {
			const { fetchFn } = await renderSection([
				{ status: 200, body: section({}, { announcements: { mode: 'off', modes: MODES, offered: true } }) },
				{ status: 404, body: { error: 'not-found' } },
			]);
			await send(section({ topics: inNews() }));

			fireEvent.click(choice(OFF));
			fireEvent.click(save());
			expect(await within(part()).findByText('Saved.')).toBeTruthy();
			expect(bodyOf(fetchFn)).toEqual({ mode: 'off' });

			fireEvent.click(choice(BUTTON));
			fireEvent.click(save());
			expect(await within(part()).findByText(/^The bot couldn't check your permissions/)).toBeTruthy();
			expect(bodyOf(fetchFn)).toEqual({ mode: 'manual' });
		});

		it('saves the button, and offers only the modes the bot takes', async () => {
			const { fetchFn } = await renderSection([
				{ status: 200, body: section({}, { announcements: { mode: 'manual', modes: MODES, offered: true } }) },
			]);
			await send(section({ topics: inNews() }, { announcements: { mode: 'off', modes: MODES, offered: true } }));
			fireEvent.click(choice(BUTTON));
			fireEvent.click(save());
			expect(await within(part()).findByText('Saved.')).toBeTruthy();
			expect(bodyOf(fetchFn)).toEqual({ mode: 'manual' });

			// A bot from before Automatic: the page doesn't offer what it would refuse.
			await send(
				section({ topics: inNews() }, { announcements: { mode: 'off', modes: ['off', 'manual'], offered: true } }),
			);
			expect(within(part()).getAllByRole('radio')).toHaveLength(2);
			expect(within(part()).queryByRole('radio', { name: AUTO })).toBeNull();
		});

		it('says when no post gets an event: a region without English posts, or neither Topics nor Notices on', async () => {
			await renderSection();
			await send(section());
			expect(within(part()).getByText(/^Events and the button come from Topics and Notices posts/)).toBeTruthy();

			await send(section({}, { announcements: { mode: 'auto', modes: MODES, offered: false } }));
			expect(within(part()).getByText(/^No post gets an event or the button in this region/)).toBeTruthy();
			expect(within(part()).queryByText(/^Events and the button come from Topics and Notices posts/)).toBeNull();
		});

		it('warns when the bot lacks Create Events, in either mode, and of Topics and Notices only while one is on', async () => {
			await renderSection();
			await send(section({ topics: inNews() }, { events: { ...EVENTS_OFF, botCanCreate: false } }));
			expect(within(part()).getByText(/^The bot lacks Create Events/)).toBeTruthy();
			expect(within(part()).queryByText(/^Events and the button come from/)).toBeNull();

			await send(
				section(
					{ topics: inNews() },
					{
						events: { ...EVENTS_OFF, botCanCreate: false },
						announcements: { mode: 'auto', modes: MODES, offered: true },
					},
				),
			);
			expect(within(part()).getByText(/^The bot lacks Create Events/)).toBeTruthy();

			// A paused Notices posts nothing, so nothing gets an event.
			await send(section({ notices: inNews({ paused: 'channel-gone' }) }));
			expect(within(part()).getByText(/^Events and the button come from/)).toBeTruthy();

			await send(section({}, { announcements: { mode: 'off', modes: MODES, offered: true } }));
			expect(within(part()).queryByText(/^Events and the button come from/)).toBeNull();
			expect(within(part()).queryByText(/^The bot lacks Create Events/)).toBeNull();
		});

		it("counts Automatic's events over the last 90 days, and says when there are none yet", async () => {
			await renderSection();
			const counts = { made: 4, corrected: 1, removed: 1 };
			await send(
				section(
					{ topics: inNews() },
					{ announcements: { mode: 'auto', modes: MODES, offered: true, autoEvents: counts } },
				),
			);
			expect(
				within(part()).getByText(
					'Recently (events to come, or ended in the last 90 days): 4 events made automatically, 1 corrected with Fix times, 1 removed.',
				),
			).toBeTruthy();

			const none = { made: 0, corrected: 0, removed: 0 };
			await send(
				section(
					{ topics: inNews() },
					{ announcements: { mode: 'auto', modes: MODES, offered: true, autoEvents: none } },
				),
			);
			expect(within(part()).getByText('No recent event made automatically.')).toBeTruthy();

			// Switched back to the button, the counts stay while there are any, and go when there are none.
			await send(
				section(
					{ topics: inNews() },
					{ announcements: { mode: 'manual', modes: MODES, offered: true, autoEvents: { ...counts, made: 1 } } },
				),
			);
			expect(
				within(part()).getByText(
					/^Recently \(events to come, or ended in the last 90 days\): 1 event made automatically/,
				),
			).toBeTruthy();
			await send(
				section(
					{ topics: inNews() },
					{ announcements: { mode: 'manual', modes: MODES, offered: true, autoEvents: none } },
				),
			);
			expect(within(part()).queryByText(/made automatically/)).toBeNull();
		});

		it('shows a moderator the mode and the counts, with no controls', async () => {
			await renderSection();
			await send(
				section(
					{ notices: inNews() },
					{
						canEdit: false,
						channels: [],
						roles: [],
						announcements: {
							mode: 'auto',
							modes: MODES,
							offered: true,
							autoEvents: { made: 2, corrected: 0, removed: 1 },
						},
					},
				),
			);

			expect(within(part()).getByText('Automatic, the Create event button where the bot is unsure.')).toBeTruthy();
			expect(
				within(part()).getByText(
					/^Recently \(events to come, or ended in the last 90 days\): 2 events made automatically/,
				),
			).toBeTruthy();
			expect(within(part()).queryByRole('radio')).toBeNull();

			await send(
				section(
					{ notices: inNews() },
					{ canEdit: false, channels: [], roles: [], announcements: { mode: 'manual', modes: MODES, offered: true } },
				),
			);
			expect(within(part()).getByText('The Create event button.')).toBeTruthy();
		});

		it("reads a mode it doesn't know as off, and a bot without counts, without losing the section", async () => {
			await renderSection();
			await send(
				section(
					{},
					{
						canEdit: false,
						channels: [],
						roles: [],
						announcements: { mode: 'later', modes: [...MODES, 'later'], offered: true },
					},
				),
			);

			expect(within(part()).getByText('Off.')).toBeTruthy();
			expect(within(part()).queryByText(/made automatically/)).toBeNull();
			expect(screen.getByRole('heading', { name: 'Lodestone news' })).toBeTruthy();
		});
	});
});
