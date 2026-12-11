import { PermissionFlagsBits } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { isAbove, readAutomationInput, readEnabled } from '../../src/dashboard/automationsApi.ts';
import { endSession, startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { saveRoleSettings } from '../../src/settings/storage.ts';
import { onChange } from '../../src/core/liveUpdates.ts';
import {
	automationsTopic,
	createAutomation,
	getAutomation,
	getMemberRuns,
	pauseAutomation,
	rolesWatchedBy,
	seedRole,
	startRun,
} from '../../src/automations/storage.ts';
import type { AutomationSpec, Step } from '../../src/automations/spec.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { KEEP_ALIVE_MS, LiveStreams, RECHECK_MS, SEND_DELAY_MS } from '../../src/dashboard/liveStreams.ts';
import { ACCESS_CACHE_MS } from '../../src/dashboard/access.ts';

const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
const NOW = 1_000_000;

// IDs as Discord's, as the spec takes only those; the server's is also
// @everyone's.
const GUILD = '900000000000000001';
const ADMINS = '910000000000000001';
const ABOVE = '910000000000000002';
const GUEST = '910000000000000003';
const BOOSTER = '910000000000000004';
const GENERAL = '920000000000000001';
const MOD_ONLY = '920000000000000002';
const ELSEWHERE = '920000000000000099';
const base = `/api/servers/${GUILD}/automations`;

const view = PermissionFlagsBits.ViewChannel;
const send = PermissionFlagsBits.SendMessages;

beforeEach(() => {
	__resetForTests();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function signedIn(userId: string): { Cookie: string } {
	return { Cookie: `__Host-session=${startSession({ id: userId, username: 'Alex' }, NOW).token}` };
}

function post(userId: string, body: unknown): RequestInit {
	return {
		method: 'POST',
		headers: { ...signedIn(userId), origin: auth.origin, 'content-type': 'application/json' },
		body: typeof body === 'string' ? body : JSON.stringify(body),
	};
}

// Roles highest first: Admins (6), Spare (5), Above (4), Guest (3), Shrimp
// Booster (2, an integration's), @everyone. u-owner owns the server; u-administrator is an
// Administrator whose highest role sits at 4, so they may give Guest but not
// Above; u-admin is an admin by role with no Manage Roles. Both admins can
// post in #general; #mod-only is the owner's alone.
function automationsApp(
	seedAutomations = vi.fn<(guildId: string) => Promise<void>>(() => Promise.resolve()),
	bot?: { highest: number; permissions: bigint[] },
) {
	const roles: Record<string, string[]> = { 'u-admin': [ADMINS] };
	const members: Record<string, boolean | Error> = {
		'u-owner': false,
		'u-administrator': true,
		'u-admin': false,
		'u-plain': false,
	};
	const guild = fakeGuild(
		GUILD,
		'Shrimp Hall',
		members,
		{ [GENERAL]: 'general', [MOD_ONLY]: 'mod-only' },
		{
			ownerId: 'u-owner',
			roles,
			serverRoles: {
				[ADMINS]: 'Admins',
				'910000000000000009': 'Spare',
				[ABOVE]: 'Above',
				[GUEST]: 'Guest',
				[BOOSTER]: { name: 'Shrimp Booster', managed: true },
				[GUILD]: '@everyone',
			},
			highest: { 'u-administrator': 4, 'u-admin': 6 },
			botCan: { [GENERAL]: [view, send] },
			memberCan: { 'u-admin': { [GENERAL]: [view, send] }, 'u-administrator': {} },
			...(bot && { bot }),
		},
	);
	saveRoleSettings(GUILD, { manageServerIsAdmin: false, adminRoleIds: [ADMINS], moderatorRoleIds: [] });
	const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW, seedAutomations });
	return { app, guild, roles, members, seedAutomations };
}

function spec(steps: Step[], trigger: AutomationSpec['trigger'] = { kind: 'member_joined' }): AutomationSpec {
	return { version: 1, trigger, conditions: [], steps, botChangesTrigger: false };
}

const welcome = spec([{ kind: 'post', channelId: GENERAL, message: 'Welcome {user}!' }]);
const checkIn = spec(
	[
		{ kind: 'wait', minutes: 43200 },
		{ kind: 'check', condition: { kind: 'has_roles', roleIds: [GUEST], match: 'any' } },
		{ kind: 'post', channelId: GENERAL, message: '{user}, still a guest?' },
	],
	{ kind: 'role_gained', roleId: GUEST },
);

type Page = {
	automations: {
		id: number;
		name: string;
		enabled: boolean;
		pausedReason: string | null;
		runsUnderWay: number;
		editable: boolean;
		spec: AutomationSpec;
	}[];
	roles: { id: string; name: string; canGive: boolean; botCanGive: boolean }[];
	botManagesRoles: boolean;
	channels: { id: string; name: string; botCanPost: boolean }[];
	limits: Record<string, number>;
	deleted?: boolean;
};

async function created(app: ReturnType<typeof automationsApp>['app'], name: string, s: AutomationSpec, as = 'u-admin') {
	const response = await app.request(base, post(as, { name, spec: s }));
	expect(response.status).toBe(200);
	const page = (await response.json()) as Page;
	return page.automations.find((a) => a.name === name)!.id;
}

describe('reading what the page sends', () => {
	it('takes a name and a spec, and the switch alone', () => {
		expect(readAutomationInput({ name: 'x', spec: {} })).toEqual({ name: 'x', spec: {} });
		expect(readAutomationInput({ name: 1, spec: {} })).toBeNull();
		expect(readAutomationInput({ name: 'x' })).toBeNull();
		expect(readAutomationInput([])).toBeNull();
		expect(readEnabled({ enabled: false })).toBe(false);
		expect(readEnabled({ enabled: 'no' })).toBeNull();
	});
});

describe('isAbove', () => {
	it('goes by position, and between equal positions the older (lower ID) role is above', () => {
		expect(isAbove({ id: '20', position: 5 }, { id: '10', position: 4 })).toBe(true);
		expect(isAbove({ id: '10', position: 5 }, { id: '20', position: 5 })).toBe(true);
		expect(isAbove({ id: '20', position: 5 }, { id: '10', position: 5 })).toBe(false);
		expect(isAbove({ id: '10', position: 5 }, { id: '10', position: 5 })).toBe(false);
	});
});

describe('the Automations page, /api/servers/:guildId/automations (decision 0028)', () => {
	it("gives an admin the server's automations, the roles (which they may give) and the channels they may post in", async () => {
		const { app } = automationsApp();

		const response = await app.request(base, { headers: signedIn('u-administrator') });

		expect(response.status).toBe(200);
		const page = (await response.json()) as Page;
		expect(page.automations).toEqual([]);
		expect(page.roles).toEqual([
			{ id: ADMINS, name: 'Admins', canGive: false, botCanGive: false },
			{ id: '910000000000000009', name: 'Spare', canGive: false, botCanGive: false },
			{ id: ABOVE, name: 'Above', canGive: false, botCanGive: false },
			{ id: GUEST, name: 'Guest', canGive: true, botCanGive: false },
			{ id: BOOSTER, name: 'Shrimp Booster', canGive: false, botCanGive: false },
		]);
		expect(page.botManagesRoles).toBe(false);
		expect(page.channels).toEqual([
			{ id: GENERAL, name: 'general', botCanPost: true },
			{ id: MOD_ONLY, name: 'mod-only', botCanPost: false },
		]);
		expect(page.limits).toMatchObject({ automations: 25, steps: 10, posts: 3, messageLength: 2000 });
	});

	it('creates one, answering the page with it switched on and nothing under way', async () => {
		const { app } = automationsApp();

		const id = await created(app, 'Welcome', welcome);

		expect(getAutomation(GUILD, id)).toMatchObject({ name: 'Welcome', spec: welcome, createdBy: 'u-admin' });
	});

	it.each([
		['not an automation', { spec: welcome }, { error: 'invalid' }],
		[
			'a spec its check refuses, naming the field',
			{ name: 'x', spec: { ...welcome, steps: [] } },
			{ error: 'invalid-spec', path: 'spec.steps', problem: 'must list 1 to 10' },
		],
		[
			'more than three posts',
			{
				name: 'x',
				spec: spec(Array.from({ length: 4 }, () => ({ kind: 'post', channelId: GENERAL, message: 'hi' }) as const)),
			},
			{ error: 'invalid-spec', path: 'spec.steps', problem: 'must post at most 3 times' },
		],
		[
			'a channel they can’t post in',
			{ name: 'x', spec: spec([{ kind: 'post', channelId: MOD_ONLY, message: 'hi' }]) },
			{ error: 'unusable-channel', channelId: MOD_ONLY },
		],
		[
			'a channel of another server',
			{ name: 'x', spec: spec([{ kind: 'post', channelId: ELSEWHERE, message: 'hi' }]) },
			{ error: 'unusable-channel', channelId: ELSEWHERE },
		],
		[
			'a role the server hasn’t',
			{ name: 'x', spec: { ...welcome, trigger: { kind: 'role_gained', roleId: '910000000000000077' } } },
			{ error: 'unknown-role', roleId: '910000000000000077' },
		],
		[
			'@everyone, which every member holds',
			{ name: 'x', spec: { ...welcome, trigger: { kind: 'role_gained', roleId: GUILD } } },
			{ error: 'unknown-role', roleId: GUILD },
		],
		[
			'giving a role they couldn’t give themselves',
			{ name: 'x', spec: spec([{ kind: 'add_roles', roleIds: [GUEST] }]) },
			{ error: 'role-not-yours', roleId: GUEST },
		],
	])('refuses %s, saving nothing', async (_name, body, answer) => {
		const { app } = automationsApp();

		const response = await app.request(base, post('u-admin', body));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual(answer);
		expect(((await (await app.request(base, { headers: signedIn('u-admin') })).json()) as Page).automations).toEqual(
			[],
		);
	});

	it('lets an admin give a role below their highest, not one above, nor one an integration holds', async () => {
		const { app } = automationsApp();
		const giving = (roleId: string) =>
			post('u-administrator', { name: roleId, spec: spec([{ kind: 'add_roles', roleIds: [roleId] }]) });

		expect((await app.request(base, giving(GUEST))).status).toBe(200);
		expect(await (await app.request(base, giving(ABOVE))).json()).toEqual({ error: 'role-not-yours', roleId: ABOVE });
		expect(await (await app.request(base, giving(BOOSTER))).json()).toEqual({
			error: 'role-not-yours',
			roleId: BOOSTER,
		});
	});

	it("says which roles the bot can give: with Manage Roles, below its highest, never an integration's", async () => {
		const { app } = automationsApp(undefined, { highest: 4, permissions: [PermissionFlagsBits.ManageRoles] });

		const page = (await (await app.request(base, { headers: signedIn('u-administrator') })).json()) as Page;

		expect(page.botManagesRoles).toBe(true);
		expect(page.roles.filter((role) => role.botCanGive).map((role) => role.id)).toEqual([GUEST]);
	});

	it('says the bot can give none without Manage Roles, and still saves a step giving one', async () => {
		const { app } = automationsApp(undefined, { highest: 6, permissions: [] });

		const response = await app.request(
			base,
			post('u-administrator', { name: 'Join role', spec: spec([{ kind: 'add_roles', roleIds: [GUEST] }]) }),
		);

		expect(response.status).toBe(200);
		const page = (await response.json()) as Page;
		expect(page.botManagesRoles).toBe(false);
		expect(page.roles.some((role) => role.botCanGive)).toBe(false);
		expect(page.automations.map((a) => a.name)).toEqual(['Join role']);
	});

	it("refuses a save that would close a loop with the server's others, switched off too, naming them", async () => {
		const { app } = automationsApp();
		const ticked = (s: AutomationSpec): AutomationSpec => ({ ...s, botChangesTrigger: true });
		const takeIt = ticked(spec([{ kind: 'remove_roles', roleIds: [GUEST] }], { kind: 'role_gained', roleId: GUEST }));
		const giveIt = ticked(spec([{ kind: 'add_roles', roleIds: [GUEST] }], { kind: 'role_lost', roleId: GUEST }));
		const id = await created(app, 'Take it', takeIt, 'u-administrator');
		await app.request(`${base}/${id}/enabled`, post('u-administrator', { enabled: false }));

		const response = await app.request(base, post('u-administrator', { name: ' Give it back ', spec: giveIt }));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'loop', names: ['Take it', 'Give it back'] });
		// Editing one into the loop's other half isn't refused for being in it itself.
		const edited = await app.request(`${base}/${id}`, post('u-administrator', { name: 'Take it', spec: giveIt }));
		expect(edited.status).toBe(200);
	});

	it("lets the owner give any role but an integration's, and anyone watch one", async () => {
		const { app } = automationsApp();

		const ownerGives = post('u-owner', { name: 'give', spec: spec([{ kind: 'add_roles', roleIds: [ABOVE] }]) });
		expect((await app.request(base, ownerGives)).status).toBe(200);
		const boosted = post('u-admin', {
			name: 'thanks',
			spec: { ...welcome, trigger: { kind: 'role_gained', roleId: BOOSTER } },
		});
		expect((await app.request(base, boosted)).status).toBe(200);
	});

	it('refuses a second automation of the same name with 409', async () => {
		const { app } = automationsApp();
		await created(app, 'Welcome', welcome);

		const response = await app.request(base, post('u-admin', { name: 'welcome', spec: welcome }));

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ error: 'duplicate' });
	});

	it("doesn't answer someone who isn't an admin", async () => {
		const { app } = automationsApp();

		expect((await app.request(base, post('u-plain', { name: 'x', spec: welcome }))).status).toBe(404);
	});

	describe('editing', () => {
		it("ends the runs under way when its steps change, which they'd stand in the wrong place of", async () => {
			const { app } = automationsApp();
			const id = await created(app, 'Check-in', checkIn);
			startRun(id, GUILD, 'u9', NOW);

			const edited = { ...checkIn, steps: checkIn.steps.slice(1) };
			const response = await app.request(`${base}/${id}`, post('u-admin', { name: 'Check-in', spec: edited }));

			expect(response.status).toBe(200);
			expect(getMemberRuns(GUILD, 'u9')).toEqual([]);
		});

		it('keeps them when only its name or conditions change', async () => {
			const { app } = automationsApp();
			const id = await created(app, 'Check-in', checkIn);
			startRun(id, GUILD, 'u9', NOW);

			const edited = { ...checkIn, conditions: [{ kind: 'is_bot', value: false }] };
			await app.request(`${base}/${id}`, post('u-admin', { name: 'Guest check-in', spec: edited }));

			expect(getMemberRuns(GUILD, 'u9')).toHaveLength(1);
			expect(getAutomation(GUILD, id)?.name).toBe('Guest check-in');
		});

		it("answers 404 for one that isn't there", async () => {
			const { app } = automationsApp();

			expect((await app.request(`${base}/999`, post('u-admin', { name: 'x', spec: welcome }))).status).toBe(404);
		});
	});

	describe('seeding a role it starts watching', () => {
		// As index.ts's seeder does once the members are fetched: every watched role seeded.
		const seeder = () =>
			vi.fn((guildId: string) => {
				for (const roleId of rolesWatchedBy(guildId)) seedRole(guildId, roleId, [], NOW);
				return Promise.resolve();
			});

		it("catches the server up when a save leaves a watched role unseeded, and not when it doesn't", async () => {
			const { app, seedAutomations } = automationsApp(seeder());

			await created(app, 'Welcome', welcome);
			expect(seedAutomations).not.toHaveBeenCalled();

			const id = await created(app, 'Check-in', checkIn);
			expect(seedAutomations).toHaveBeenCalledExactlyOnceWith(GUILD);

			await app.request(`${base}/${id}`, post('u-admin', { name: 'Check-in again', spec: checkIn }));
			expect(seedAutomations).toHaveBeenCalledTimes(1);
		});

		it('tries a seed that failed again at the next save, logging the failure', async () => {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			const seedAutomations = vi.fn<(guildId: string) => Promise<void>>(() =>
				Promise.reject(new Error('Members timed out')),
			);
			const { app } = automationsApp(seedAutomations);

			const id = await created(app, 'Check-in', checkIn);
			await vi.waitFor(() => expect(error).toHaveBeenCalled());
			await app.request(`${base}/${id}`, post('u-admin', { name: 'Check-in again', spec: checkIn }));

			expect(seedAutomations).toHaveBeenCalledTimes(2);
			expect(error).toHaveBeenCalledWith(`Couldn't seed the automations of server ${GUILD}:`, expect.any(Error));
		});

		it("doesn't start a second seed while one is under way", async () => {
			let finish!: () => void;
			const seedAutomations = vi.fn<(guildId: string) => Promise<void>>(
				() =>
					new Promise<void>((resolve) => {
						finish = resolve;
					}),
			);
			const { app } = automationsApp(seedAutomations);

			const id = await created(app, 'Check-in', checkIn);
			await app.request(`${base}/${id}`, post('u-admin', { name: 'Check-in again', spec: checkIn }));

			expect(seedAutomations).toHaveBeenCalledTimes(1);
			finish();
		});
	});

	it('asks Discord afresh before a change, so an admin who lost the role within the 30 s answer is refused', async () => {
		const { app, roles } = automationsApp();
		const id = await created(app, 'Welcome', welcome);
		expect((await app.request(base, { headers: signedIn('u-admin') })).status).toBe(200);

		roles['u-admin'] = [];

		for (const [path, body] of [
			[base, { name: 'Another', spec: welcome }],
			[`${base}/${id}`, { name: 'Renamed', spec: welcome }],
			[`${base}/${id}/enabled`, { enabled: false }],
			[`${base}/${id}/delete`, {}],
		] as const) {
			expect((await app.request(path, post('u-admin', body))).status).toBe(404);
		}
		expect(getAutomation(GUILD, id)).toMatchObject({ name: 'Welcome', enabled: true });
	});

	describe("posts in a channel the admin can't view (the owner's call, 2026-12-10)", () => {
		const ownersPost = spec([
			{ kind: 'post', channelId: MOD_ONLY, message: 'Kept for the owner: {user} joined' },
			{ kind: 'post', channelId: GENERAL, message: 'Welcome {user}!' },
		]);

		it('shows them neither its channel nor its message, and not as editable', async () => {
			const { app } = automationsApp();
			const id = await created(app, 'Owner welcome', ownersPost, 'u-owner');

			const page = (await (await app.request(base, { headers: signedIn('u-admin') })).json()) as Page & {
				automations: { id: number; editable: boolean; spec: AutomationSpec }[];
			};

			const seen = page.automations.find((a) => a.id === id)!;
			expect(seen.editable).toBe(false);
			expect(seen.spec.steps).toEqual([
				{ kind: 'post', hidden: true },
				{ kind: 'post', channelId: GENERAL, message: 'Welcome {user}!' },
			]);
			expect(JSON.stringify(page)).not.toContain('Kept for the owner');
			expect(JSON.stringify(page)).not.toContain(MOD_ONLY);
		});

		it('shows the owner all of it, editable', async () => {
			const { app } = automationsApp();
			const id = await created(app, 'Owner welcome', ownersPost, 'u-owner');

			const page = (await (await app.request(base, { headers: signedIn('u-owner') })).json()) as {
				automations: { id: number; editable: boolean; spec: AutomationSpec }[];
			};

			expect(page.automations.find((a) => a.id === id)).toMatchObject({ editable: true, spec: ownersPost });
		});

		it('still lets them switch it off and delete it', async () => {
			const { app } = automationsApp();
			const id = await created(app, 'Owner welcome', ownersPost, 'u-owner');

			expect((await app.request(`${base}/${id}/enabled`, post('u-admin', { enabled: false }))).status).toBe(200);
			expect((await app.request(`${base}/${id}/delete`, post('u-admin', {}))).status).toBe(200);
			expect(getAutomation(GUILD, id)).toBeNull();
		});

		it("doesn't hide a post in a channel that's gone: there's nothing left to keep from them", async () => {
			const { app } = automationsApp();
			const gone = createAutomation(
				GUILD,
				{ name: 'Old', spec: spec([{ kind: 'post', channelId: ELSEWHERE, message: 'hi' }]) },
				'u-owner',
				NOW,
			);
			if (!gone.ok) throw new Error(gone.error);

			const page = (await (await app.request(base, { headers: signedIn('u-admin') })).json()) as {
				automations: { editable: boolean; spec: AutomationSpec }[];
			};

			expect(page.automations[0]).toMatchObject({
				editable: true,
				spec: { steps: [{ kind: 'post', channelId: ELSEWHERE, message: 'hi' }] },
			});
		});
	});

	describe('the switch and deleting', () => {
		it('switches one off, and on again clearing its pause', async () => {
			const { app } = automationsApp();
			const id = await created(app, 'Welcome', welcome);
			pauseAutomation(id, 'channel gone');

			const off = await app.request(`${base}/${id}/enabled`, post('u-admin', { enabled: false }));
			expect(((await off.json()) as Page).automations[0]).toMatchObject({
				enabled: false,
				pausedReason: 'channel gone',
			});

			const on = await app.request(`${base}/${id}/enabled`, post('u-admin', { enabled: true }));
			expect(((await on.json()) as Page).automations[0]).toMatchObject({ enabled: true, pausedReason: null });
		});

		it("refuses an admin switching on one that gives a role they couldn't give, but lets them switch it off", async () => {
			const { app } = automationsApp();
			const ownersOwn = await created(app, 'Give Above', spec([{ kind: 'add_roles', roleIds: [ABOVE] }]), 'u-owner');

			const off = await app.request(`${base}/${ownersOwn}/enabled`, post('u-administrator', { enabled: false }));
			expect(off.status).toBe(200);
			const on = await app.request(`${base}/${ownersOwn}/enabled`, post('u-administrator', { enabled: true }));

			expect(on.status).toBe(400);
			expect(await on.json()).toEqual({ error: 'role-not-yours', roleId: ABOVE });
			expect(getAutomation(GUILD, ownersOwn)?.enabled).toBe(false);
		});

		it('deletes one, a second delete (another tab) answering deleted: false', async () => {
			const { app } = automationsApp();
			const id = await created(app, 'Welcome', welcome);

			const first = (await (await app.request(`${base}/${id}/delete`, post('u-admin', {}))).json()) as Page;
			const second = (await (await app.request(`${base}/${id}/delete`, post('u-admin', {}))).json()) as Page;

			expect(first).toMatchObject({ deleted: true, automations: [] });
			expect(second.deleted).toBe(false);
		});
	});

	it("tells the page's open streams of each change (decision 0020)", async () => {
		const { app } = automationsApp();
		const told = vi.fn();
		const stop = onChange(automationsTopic(GUILD), told);

		const id = await created(app, 'Welcome', welcome);
		await app.request(`${base}/${id}/enabled`, post('u-admin', { enabled: false }));
		await app.request(`${base}/${id}/delete`, post('u-admin', {}));
		stop();

		expect(told).toHaveBeenCalledTimes(3);
	});
});

/** A server-sent event stream read one event at a time, comments skipped (as liveStreams.test.ts reads them). */
function eventsOf(response: Response) {
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	return {
		async next(): Promise<{ event: string; data: string } | 'closed'> {
			for (;;) {
				const end = buffer.indexOf('\n\n');
				if (end >= 0) {
					const block = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					if (block.startsWith(':')) return { event: 'comment', data: block.slice(1).trim() };
					const event = { event: 'message', data: '' };
					const data: string[] = [];
					for (const line of block.split('\n')) {
						const [field, ...rest] = line.split(': ');
						if (field === 'event') event.event = rest.join(': ');
						if (field === 'data') data.push(rest.join(': '));
					}
					event.data = data.join('\n');
					return event;
				}
				const { value, done } = await reader.read();
				if (done) return 'closed';
				buffer += decoder.decode(value, { stream: true });
			}
		},
		cancel: () => reader.cancel(),
	};
}

describe("the page's live updates, /api/servers/:guildId/automations/events (decision 0020)", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	// Moved on past the 30 s access answer, which the recheck reads (decision 0012).
	let clock = NOW;
	function streamingApp() {
		clock = NOW;
		const { guild, roles, members } = automationsApp();
		const app = createApp({ auth, client: fakeClient([guild]), now: () => clock, streams: new LiveStreams(() => 0.5) });
		return { app, roles, members };
	}
	// The next event that isn't a keep-alive comment.
	const nextPage = async (events: ReturnType<typeof eventsOf>) => {
		let event = await events.next();
		while (event !== 'closed' && event.event === 'comment') event = await events.next();
		return event;
	};

	const pageOf = (event: { event: string; data: string } | 'closed') => {
		if (event === 'closed' || event.event !== 'page') throw new Error(`not a page: ${JSON.stringify(event)}`);
		return JSON.parse(event.data) as {
			automations: { name: string; pausedReason: string | null; editable: boolean; spec: AutomationSpec }[];
		};
	};

	it('sends the page as it opens, and again after a change made elsewhere, such as the runner pausing one', async () => {
		const { app } = streamingApp();
		const welcomeId = createAutomation(GUILD, { name: 'Welcome', spec: welcome }, 'u-owner', NOW);
		if (!welcomeId.ok) throw new Error(welcomeId.error);
		const response = await app.request(`${base}/events`, { headers: signedIn('u-admin') });
		const events = eventsOf(response);

		expect(pageOf(await nextPage(events)).automations.map((a) => a.name)).toEqual(['Welcome']);

		pauseAutomation(welcomeId.value.id, 'channel gone');
		await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);

		expect(pageOf(await nextPage(events)).automations[0]?.pausedReason).toBe('channel gone');
		await events.cancel();
	});

	it("sends each admin the page as they may see it: a post in a channel they can't view hidden", async () => {
		const { app } = streamingApp();
		createAutomation(
			GUILD,
			{ name: 'Owner', spec: spec([{ kind: 'post', channelId: MOD_ONLY, message: 'secret' }]) },
			'u-owner',
			NOW,
		);
		const events = eventsOf(await app.request(`${base}/events`, { headers: signedIn('u-admin') }));

		const page = pageOf(await nextPage(events));

		expect(page.automations[0]).toMatchObject({ editable: false, spec: { steps: [{ kind: 'post', hidden: true }] } });
		await events.cancel();
	});

	it("doesn't open for someone who isn't an admin, and ends once one no longer is", async () => {
		const { app, roles } = streamingApp();
		expect((await app.request(`${base}/events`, { headers: signedIn('u-plain') })).status).toBe(404);
		const events = eventsOf(await app.request(`${base}/events`, { headers: signedIn('u-admin') }));
		await nextPage(events);

		roles['u-admin'] = [];
		clock += ACCESS_CACHE_MS + 1;
		await vi.advanceTimersByTimeAsync(RECHECK_MS);

		let event = await nextPage(events);
		while (event !== 'closed' && event.event === 'page') event = await nextPage(events);
		expect(event).toEqual({ event: 'end', data: JSON.stringify({ reason: 'not-found' }) });
	});

	it("sends the members part way through at the minute's recheck, which no change to the topic tells", async () => {
		const { app } = streamingApp();
		const created = createAutomation(GUILD, { name: 'Welcome', spec: welcome }, 'u-owner', NOW);
		if (!created.ok) throw new Error(created.error);
		const events = eventsOf(await app.request(`${base}/events`, { headers: signedIn('u-admin') }));
		await nextPage(events);

		startRun(created.value.id, GUILD, 'u9', NOW);
		await vi.advanceTimersByTimeAsync(RECHECK_MS);

		const page = pageOf(await nextPage(events)) as unknown as { automations: { runsUnderWay: number }[] };
		expect(page.automations[0]?.runsUnderWay).toBe(1);
		await events.cancel();
	});

	it('sends nothing at the recheck when nothing they see changed', async () => {
		const { app } = streamingApp();
		const events = eventsOf(await app.request(`${base}/events`, { headers: signedIn('u-admin') }));
		await nextPage(events);

		await vi.advanceTimersByTimeAsync(RECHECK_MS + KEEP_ALIVE_MS);

		expect(await events.next()).toEqual({ event: 'comment', data: 'keep-alive' });
		await events.cancel();
	});

	it("keeps going when Discord doesn't answer the recheck, and ends once they've signed out", async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { app, members } = streamingApp();
		const { token } = startSession({ id: 'u-admin', username: 'Alex' }, NOW);
		const events = eventsOf(await app.request(`${base}/events`, { headers: { Cookie: `__Host-session=${token}` } }));
		await nextPage(events);

		members['u-admin'] = new Error('socket hang up');
		await vi.advanceTimersByTimeAsync(RECHECK_MS + KEEP_ALIVE_MS);
		expect(await events.next()).toEqual({ event: 'comment', data: 'keep-alive' });

		endSession(token);
		await vi.advanceTimersByTimeAsync(RECHECK_MS);
		expect(await nextPage(events)).toEqual({ event: 'end', data: JSON.stringify({ reason: 'signed-out' }) });
	});
});
