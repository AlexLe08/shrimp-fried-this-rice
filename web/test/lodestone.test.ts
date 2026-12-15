import { describe, expect, it, vi } from 'vitest';
import {
	isLodestoneSection,
	saveCategory,
	saveAnnouncements,
	saveEvents,
	saveGeneral,
	sendTestPost,
	type LodestoneSection,
} from '../src/lodestone.ts';

const GUILD = '123456789012345678';
const URL = `/api/servers/${GUILD}/ffxiv/lodestone`;

const SECTION: LodestoneSection = {
	canEdit: true,
	locale: 'na',
	locales: ['na', 'eu', 'fr', 'de', 'jp'],
	moderatorsSee: false,
	categories: [
		{
			category: 'topics',
			subscription: {
				channel: { state: 'set', id: '1', name: 'news', botMissing: ['EmbedLinks'] },
				mentionRole: { id: '9', name: null },
				botCanPing: false,
				paused: 'missing-permissions',
			},
		},
		{ category: 'notices', subscription: null },
	],
	channels: [{ id: '1', name: 'news', botMissing: null }],
	roles: [{ id: '9', name: 'Officers', mentionable: true }],
	announcements: { mode: 'manual', modes: ['off', 'manual', 'auto'], offered: true },
	events: {
		on: false,
		kinds: ['all-worlds'],
		dataCenter: null,
		offered: true,
		botCanCreate: true,
		allKinds: ['all-worlds', 'data-center', 'lodestone', 'companion', 'mog-station', 'other'],
		dataCenters: ['Aether', 'Primal'],
	},
};

const answering = (status: number, body: unknown) =>
	vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
		Promise.resolve(new Response(JSON.stringify(body), { status })),
	);

describe('isLodestoneSection', () => {
	it('reads the section, a test post answer included, an announcements mode from a later bot, and the auto counts', () => {
		expect(isLodestoneSection(SECTION)).toBe(true);
		expect(
			isLodestoneSection({
				...SECTION,
				announcements: { mode: 'later', modes: ['off', 'manual', 'auto', 'later'], offered: true },
			}),
		).toBe(true);
		expect(
			isLodestoneSection({
				...SECTION,
				announcements: { ...SECTION.announcements, autoEvents: { made: 3, corrected: 1, removed: 0 } },
			}),
		).toBe(true);
		expect(isLodestoneSection({ sent: true, ...SECTION })).toBe(true);
	});

	it.each([
		['an unknown category', { ...SECTION, categories: [{ category: 'news', subscription: null }] }],
		[
			'an unknown pause',
			{
				...SECTION,
				categories: [{ category: 'topics', subscription: { ...SECTION.categories[0]!.subscription, paused: 'x' } }],
			},
		],
		['an unknown permission', { ...SECTION, channels: [{ id: '1', name: 'news', botMissing: ['Speak'] }] }],
		['roles not a list', { ...SECTION, roles: 'x' }],
		['no events', { ...SECTION, events: undefined }],
		['no announcements', { ...SECTION, announcements: undefined }],
		['an announcements mode not text', { ...SECTION, announcements: { ...SECTION.announcements, mode: 1 } }],
		[
			'auto counts not whole numbers',
			{ ...SECTION, announcements: { ...SECTION.announcements, autoEvents: { made: 1.5, corrected: 0, removed: 0 } } },
		],
		[
			'auto counts missing one',
			{ ...SECTION, announcements: { ...SECTION.announcements, autoEvents: { made: 1, corrected: 0 } } },
		],
		['an unknown event kind', { ...SECTION, events: { ...SECTION.events, kinds: ['housing'] } }],
	])('refuses %s', (_, body) => {
		expect(isLodestoneSection(body)).toBe(false);
	});
});

describe("the Lodestone section's writes", () => {
	it('posts a category, the region and toggle, and a test post as JSON to their routes', async () => {
		const fetchFn = answering(200, SECTION);
		const asFetch = fetchFn as unknown as typeof fetch;

		expect(await saveCategory(GUILD, { category: 'topics', channelId: '1', mentionRoleId: null }, asFetch)).toEqual({
			ok: true,
			section: SECTION,
		});
		await saveGeneral(GUILD, { locale: 'eu', moderatorsSee: true }, asFetch);
		await saveEvents(GUILD, { on: true, kinds: ['data-center'], dataCenter: 'Aether' }, asFetch);
		await sendTestPost(GUILD, 'notices', asFetch);
		await saveAnnouncements(GUILD, 'off', asFetch);

		expect(fetchFn.mock.calls.map(([url, init]) => [url, init?.method, JSON.parse(init?.body as string)])).toEqual([
			[`${URL}/categories`, 'POST', { category: 'topics', channelId: '1', mentionRoleId: null }],
			[`${URL}/settings`, 'POST', { locale: 'eu', moderatorsSee: true }],
			[`${URL}/events`, 'POST', { on: true, kinds: ['data-center'], dataCenter: 'Aether' }],
			[`${URL}/test`, 'POST', { category: 'notices' }],
			[`${URL}/announcements`, 'POST', { mode: 'off' }],
		]);
	});

	it.each(['unusable-channel', 'unknown-role', 'role-not-pingable', 'not-subscribed', 'no-news-yet', 'refused'])(
		'names the refusal %s',
		async (error) => {
			const answer = await sendTestPost(GUILD, 'topics', answering(400, { error }) as unknown as typeof fetch);
			expect(answer).toEqual({ ok: false, problem: error });
		},
	);

	it('gives a busy test post as too many requests, and the bot failing to send as failed', async () => {
		expect(
			await sendTestPost(GUILD, 'topics', answering(429, { error: 'too-soon' }) as unknown as typeof fetch),
		).toEqual({ ok: false, problem: 'too-many-requests' });
		expect(await sendTestPost(GUILD, 'topics', answering(502, { error: 'failed' }) as unknown as typeof fetch)).toEqual(
			{
				ok: false,
				problem: 'failed',
			},
		);
	});
});
