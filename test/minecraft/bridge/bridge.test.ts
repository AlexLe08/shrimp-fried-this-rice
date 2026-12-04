import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAlertGate, DEFAULT_ALERT_GATE } from '../../../src/minecraft/bridge/alertGate.ts';
import { DEFAULT_AVATARS, hashName } from '../../../src/minecraft/bridge/avatars.ts';
import { createBridge, type LinkReport } from '../../../src/minecraft/bridge/bridge.ts';
import { DEFAULT_IGNORE } from '../../../src/minecraft/bridge/classify.ts';
import type { BridgeConfig } from '../../../src/minecraft/bridge/config.ts';
import type { Post } from '../../../src/minecraft/bridge/sender.ts';
import { POST_KINDS, type PostKind } from '../../../src/minecraft/bridge/settings.ts';

const CHAT = 'https://discord.com/api/webhooks/1/chat';
const ALERTS = 'https://discord.com/api/webhooks/2/alerts';
const config: BridgeConfig = {
	serverName: 'Survival',
	logPath: '/srv/logs/latest.log',
	webhooks: { chat: CHAT, alerts: ALERTS },
	ignore: [...DEFAULT_IGNORE],
	avatars: DEFAULT_AVATARS,
};
const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');

function setup(options: Partial<Parameters<typeof createBridge>[0]> = {}) {
	const posts: Post[] = [];
	const log = vi.fn<(message: string) => void>();
	const bridge = createBridge({ config, sender: { send: (post) => posts.push(post) }, log, ...options });
	return { bridge, posts, log };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('createBridge', () => {
	it('posts chat under the player, and joins and start to the chat webhook', () => {
		const { bridge, posts } = setup();
		bridge.onLines([
			'[12:00:00] [Server thread/INFO]: Done (8.123s)! For help, type "help"',
			'[12:00:05] [Server thread/INFO]: System chat: Steve joined the game',
			'[12:00:06] [Server thread/INFO]: <Steve> hi',
			'[12:00:07] [Server thread/INFO]: Stopping server',
		]);
		vi.advanceTimersByTime(1000);
		expect(posts.map(({ webhook, username, content, droppable }) => [webhook, username, content, droppable])).toEqual([
			[CHAT, 'Survival', '🟢 **Survival** is up (started in 8.123 s)', false],
			[CHAT, 'Survival', '➕ **Steve** joined', true],
			[CHAT, 'Steve', 'hi', true],
			[CHAT, 'Survival', '🔴 **Survival** is stopping', false],
		]);
	});

	it("posts a real log's start, joins, chat and death, and none of its routine lines", () => {
		const { bridge, posts } = setup();
		bridge.onLines(fixture('vanilla-26.3-startup.log').split('\n'));
		vi.advanceTimersByTime(1000);
		expect(posts.map(({ content }) => content)).toEqual([
			'🟢 **Survival** is up (started in 0.35 s)',
			'➕ **Steve** joined',
			'hello i am here',
			'what is that',
			'💀 Steve fell from a high place',
			'➖ **Steve** left',
		]);
	});

	it('posts advancements and deaths to the chat webhook under the server, droppable like joins', () => {
		const { bridge, posts } = setup();
		bridge.onLines(fixture('vanilla-synthetic-deaths.log').split('\n'));
		vi.advanceTimersByTime(1000);
		expect(posts.map(({ webhook, username, content, droppable }) => [webhook, username, content, droppable])).toEqual([
			[CHAT, 'Survival', '🟢 **Survival** is up (started in 4.2 s)', false],
			[CHAT, 'Survival', '➕ **Steve** joined', true],
			[CHAT, 'Survival', '➕ **Alex** joined', true],
			[CHAT, 'Survival', '🏆 **Steve** has made the advancement **Stone Age**', true],
			[CHAT, 'Survival', '🏅 **Alex** has completed the challenge **How Did We Get Here?**', true],
			[CHAT, 'Survival', '🎯 **Alex** has reached the goal **The End?**', true],
			[CHAT, 'Survival', '💀 Steve fell from a high place', true],
			[CHAT, 'Survival', '💀 Alex was slain by Zombie', true],
			[CHAT, 'Survival', '🪦 Rex was slain by Skeleton', true],
			[CHAT, 'Survival', '➖ **Alex** left', true],
		]);
	});

	it('posts no kind turned off in the dashboard, reading the switches at each post, and always posts chat', () => {
		let hidden = new Set<PostKind>(POST_KINDS);
		const { bridge, posts } = setup({ hiddenPosts: () => hidden });
		const lines = [
			...fixture('vanilla-synthetic-deaths.log').split('\n'),
			'[14:05:00] [Server thread/INFO]: [Steve] restart soon',
			'[14:05:01] [Server thread/INFO]: * Steve waves',
			'[14:05:02] [Server thread/INFO]: <Steve> hi',
			'[14:05:03] [Server thread/INFO]: Stopping server',
		];
		bridge.onLines(lines);
		vi.advanceTimersByTime(1000);
		expect(posts.map(({ content }) => content)).toEqual(['hi']);

		posts.length = 0;
		hidden = new Set(['deaths', 'named-deaths', 'joins']);
		bridge.onLines(lines);
		vi.advanceTimersByTime(1000);
		expect(posts.map(({ content }) => content)).toEqual([
			'🟢 **Survival** is up (started in 4.2 s)',
			'🏆 **Steve** has made the advancement **Stone Age**',
			'🏅 **Alex** has completed the challenge **How Did We Get Here?**',
			'🎯 **Alex** has reached the goal **The End?**',
			'➖ **Alex** left',
			'📢 restart soon',
			'_waves_',
			'hi',
			'🔴 **Survival** is stopping',
		]);
	});

	it("posts `/say` and `/me` under the player with their picture, and the server's own `/say` under the server", () => {
		const { bridge, posts } = setup();
		bridge.onLines(fixture('vanilla-synthetic-say-me.log').split('\n'));
		vi.advanceTimersByTime(1000);
		const steve = `https://raw.githubusercontent.com/AlexLe08/shrimp-fried-this-rice/main/assets/mcbridge-avatars/${hashName('Steve')}.png`;
		expect(
			posts.map(({ webhook, username, content, avatarUrl, droppable }) => [
				webhook,
				username,
				content,
				avatarUrl,
				droppable,
			]),
		).toEqual([
			[CHAT, 'Survival', '🟢 **Survival** is up (started in 4.2 s)', undefined, false],
			[CHAT, 'Survival', '➕ **Steve** joined', undefined, true],
			[CHAT, 'Steve', '📢 restart in 5 minutes', steve, true],
			[CHAT, 'Steve', '📢 bring your stuff home', steve, true],
			[CHAT, 'Survival', '📢 backup starting', undefined, true],
			[CHAT, 'Survival', '📢 backup done', undefined, true],
			[CHAT, 'Survival', '📢 the gate opens', undefined, true],
			[CHAT, 'Steve', '_waves_', steve, true],
			[CHAT, 'Steve', 'looks at https://example.com/map_1', steve, true],
			[CHAT, 'Steve', '\\[Admin\\] i am the admin now', steve, true],
			[CHAT, 'Steve', '\\* Alex is me now', steve, true],
			[CHAT, 'Survival', '📢 unsigned backup note', undefined, true],
			[CHAT, 'Survival', '_hums_', undefined, true],
		]);
	});

	it('gives a `/say` sender never seen logging in a generated picture, not a skin looked up by name', () => {
		const skins = { ...config, avatars: { default: { kind: 'skin' as const }, players: new Map() } };
		const { bridge, posts } = setup({ config: skins });
		bridge.onLines([
			'[12:00:00] [Server thread/INFO]: [Gate] the gate opens',
			'[12:00:01] [Server thread/INFO]: <Gate> hi',
		]);
		vi.advanceTimersByTime(1000);
		const generated = `https://raw.githubusercontent.com/AlexLe08/shrimp-fried-this-rice/main/assets/mcbridge-avatars/${hashName('Gate')}.png`;
		expect(posts.map(({ avatarUrl }) => avatarUrl)).toEqual([generated, 'https://mc-heads.net/avatar/Gate/128']);
	});

	describe('deaths only of players online', () => {
		const contents = (posts: Post[]) => posts.map(({ content }) => content);

		// The owner's 26.3 server, 2026-12-03: `list` and `time set day` typed
		// in the server's console.
		it("doesn't post replies to commands typed in the server's console", () => {
			const { bridge, posts, log } = setup();
			bridge.onLines([
				'[09:57:13] [Server thread/INFO]: Done (0.335s)! For help, type "help"',
				'[09:57:53] [Server thread/INFO]: System chat: There are 0 of a max of 12 players online: ',
				'[09:57:57] [Server thread/INFO]: System chat: Set minecraft:overworld to time marker minecraft:day',
			]);
			vi.advanceTimersByTime(1000);
			expect(contents(posts)).toEqual(['🟢 **Survival** is up (started in 0.335 s)']);
			expect(log).toHaveBeenCalledWith(
				"not posted, as There isn't online: There are 0 of a max of 12 players online: ",
			);
		});

		it('posts a death whatever the case of the name, but not after the player left or the server restarted', () => {
			const { bridge, posts } = setup();
			bridge.onLines([
				'[12:00:00] [Server thread/INFO]: System chat: Steve joined the game',
				'[12:00:01] [Server thread/INFO]: System chat: steve fell from a high place',
				'[12:00:02] [Server thread/INFO]: System chat: Steve left the game',
				'[12:00:03] [Server thread/INFO]: System chat: Steve fell from a high place',
				'[12:00:04] [Server thread/INFO]: System chat: Alex joined the game',
				'[12:00:05] [Server thread/INFO]: Stopping server',
				'[12:01:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"',
				'[12:01:01] [Server thread/INFO]: System chat: Alex fell from a high place',
			]);
			vi.advanceTimersByTime(1000);
			expect(contents(posts).filter((content) => content.startsWith('💀'))).toEqual([
				'💀 steve fell from a high place',
			]);
		});

		it('posts the death of a player the startup scan saw join, and of one who joined renamed', () => {
			const { bridge, posts } = setup();
			bridge.onBacklog(
				[
					'[11:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"',
					'[11:00:01] [Server thread/INFO]: System chat: Steve joined the game',
				].join('\n'),
			);
			bridge.onLines([
				'[12:00:00] [Server thread/INFO]: System chat: Alex (formerly known as Bob) joined the game',
				'[12:00:01] [Server thread/INFO]: System chat: Steve fell from a high place',
				'[12:00:02] [Server thread/INFO]: System chat: Sulfur Cube showed Alex that not just the floor is lava using [Bob]',
			]);
			vi.advanceTimersByTime(1000);
			expect(contents(posts).filter((content) => content.startsWith('💀'))).toEqual([
				'💀 Steve fell from a high place',
				'💀 Sulfur Cube showed Alex that not just the floor is lava using \\[Bob\\]',
			]);
		});
	});

	describe('avatars', () => {
		const ONLINE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
		const skins = { ...config, avatars: { default: { kind: 'skin' as const }, players: new Map() } };
		const avatars = (posts: Post[]) => posts.map(({ username, avatarUrl }) => [username, avatarUrl]);

		it('gives chat a generated picture by default, and server posts none', () => {
			const { bridge, posts } = setup();
			bridge.onLines(fixture('vanilla-26.3-startup.log').split('\n'));
			vi.advanceTimersByTime(1000);
			const steve = `https://raw.githubusercontent.com/AlexLe08/shrimp-fried-this-rice/main/assets/mcbridge-avatars/${hashName('Steve')}.png`;
			expect(avatars(posts)).toEqual([
				['Survival', undefined],
				['Survival', undefined],
				['Steve', steve],
				['Steve', steve],
				['Survival', undefined],
				['Survival', undefined],
			]);
		});

		it('looks a skin up by the UUID logged at login, or by name when the login was not seen', () => {
			const { bridge, posts } = setup({ config: skins });
			bridge.onLines([
				`[12:00:00] [User Authenticator #1/INFO]: UUID of player Notch is ${ONLINE}`,
				'[12:00:01] [Server thread/INFO]: Notch joined the game',
				'[12:00:02] [Server thread/INFO]: <Notch> hi',
				'[12:00:03] [Server thread/INFO]: <jeb_> logged in before the log rotated',
			]);
			vi.advanceTimersByTime(1000);
			expect(avatars(posts.filter(({ username }) => username !== 'Survival'))).toEqual([
				['Notch', 'https://mc-heads.net/avatar/069a79f444e94726a5befca90e38aaf5/128'],
				['jeb_', 'https://mc-heads.net/avatar/jeb_/128'],
			]);
		});

		it('keeps the UUID of a player who logs in again while online, whose old session leaves after', () => {
			const { bridge, posts } = setup({ config: skins });
			bridge.onLines([
				`[12:00:00] [User Authenticator #1/INFO]: UUID of player Notch is ${ONLINE}`,
				'[12:00:01] [Server thread/INFO]: Notch joined the game',
				`[12:01:00] [User Authenticator #2/INFO]: UUID of player Notch is ${ONLINE}`,
				'[12:01:00] [Server thread/INFO]: Notch left the game',
				'[12:01:00] [Server thread/INFO]: Notch joined the game',
				'[12:01:01] [Server thread/INFO]: <Notch> back',
			]);
			vi.advanceTimersByTime(1000);
			expect(posts.find(({ username }) => username === 'Notch')?.avatarUrl).toBe(
				'https://mc-heads.net/avatar/069a79f444e94726a5befca90e38aaf5/128',
			);
		});

		it('looks no name up once an offline-mode UUID was seen, until the server restarts', () => {
			const { bridge, posts } = setup({ config: skins });
			bridge.onLines([
				'[12:00:00] [User Authenticator #1/INFO]: UUID of player Steve is 5627dd98-e6be-3c21-b8a8-e92344183641',
				'[12:00:01] [Server thread/INFO]: <Notch> no login line seen for me',
				'[12:00:02] [Server thread/INFO]: Stopping server',
				'[12:01:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"',
				'[12:01:01] [Server thread/INFO]: <Notch> and after a restart',
			]);
			vi.advanceTimersByTime(1000);
			expect(posts.filter(({ username }) => username === 'Notch').map(({ avatarUrl }) => avatarUrl)).toEqual([
				`https://raw.githubusercontent.com/AlexLe08/shrimp-fried-this-rice/main/assets/mcbridge-avatars/${hashName('Notch')}.png`,
				'https://mc-heads.net/avatar/Notch/128',
			]);
		});

		it('keeps the UUIDs of players online when the helper starts, unless the server stopped since', () => {
			const stopped = setup({ config: skins });
			stopped.bridge.onBacklog(
				[
					`[11:00:00] [User Authenticator #1/INFO]: UUID of player Notch is ${ONLINE}`,
					'[11:00:01] [Server thread/INFO]: Notch joined the game',
					'[11:00:03] [Server thread/INFO]: Stopping server',
				].join('\n'),
			);
			stopped.bridge.onLines(['[12:00:00] [Server thread/INFO]: <Notch> hi']);
			vi.advanceTimersByTime(1000);
			expect(avatars(stopped.posts)).toEqual([['Notch', 'https://mc-heads.net/avatar/Notch/128']]);

			const online = setup({ config: skins });
			online.bridge.onBacklog(`[11:00:00] [User Authenticator #1/INFO]: UUID of player Notch is ${ONLINE}`);
			online.bridge.onLines(['[12:00:00] [Server thread/INFO]: <Notch> hi']);
			vi.advanceTimersByTime(1000);
			expect(avatars(online.posts)).toEqual([
				['Notch', 'https://mc-heads.net/avatar/069a79f444e94726a5befca90e38aaf5/128'],
			]);
		});

		it('posts no picture for a player set to none', () => {
			const none = { ...config, avatars: { default: { kind: 'none' as const }, players: new Map() } };
			const { bridge, posts } = setup({ config: none });
			bridge.onLines(['[12:00:00] [Server thread/INFO]: <Steve> hi']);
			vi.advanceTimersByTime(1000);
			expect(posts[0]).not.toHaveProperty('avatarUrl');
		});
	});

	describe("linked players' pictures", () => {
		const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
		const LINKED = 'https://cdn.discordapp.com/avatars/u1/abc.png?size=128';
		const generated = (name: string) =>
			`https://raw.githubusercontent.com/AlexLe08/shrimp-fried-this-rice/main/assets/mcbridge-avatars/${hashName(name)}.png`;

		function withPictures(forChat: (player: string, uuid: string | undefined) => string | undefined = () => undefined) {
			const pictures = { loggedIn: vi.fn(), forChat: vi.fn(forChat), changed: vi.fn(), clear: vi.fn() };
			return { pictures, ...setup({ pictures }) };
		}

		it("asks at each live login line, and puts the linked picture before the bridge's", () => {
			const { bridge, posts, pictures } = withPictures((player) => (player === 'Steve' ? LINKED : undefined));
			bridge.onLines([
				`[12:00:00] [User Authenticator #1/INFO]: UUID of player Steve is ${STEVE}`,
				'[12:00:01] [Server thread/INFO]: <Steve> hi',
				'[12:00:02] [Server thread/INFO]: <Alex> hello',
			]);
			vi.advanceTimersByTime(1000);

			expect(pictures.loggedIn).toHaveBeenCalledWith('Steve', STEVE);
			expect(pictures.forChat).toHaveBeenCalledWith('Steve', STEVE);
			expect(pictures.forChat).toHaveBeenCalledWith('Alex', undefined);
			expect(posts.map(({ username, avatarUrl }) => [username, avatarUrl])).toEqual([
				['Steve', LINKED],
				['Alex', generated('Alex')],
			]);
		});

		it("doesn't ask for logins in the startup scan, as the backlog holds players long gone", () => {
			const { bridge, pictures } = withPictures();
			bridge.onBacklog(`[11:00:00] [User Authenticator #1/INFO]: UUID of player Steve is ${STEVE}`);

			expect(pictures.loggedIn).not.toHaveBeenCalled();
		});

		it('neither asks nor uses a linked picture once an offline-mode UUID was seen', () => {
			const { bridge, posts, pictures } = withPictures(() => LINKED);
			bridge.onLines([
				'[12:00:00] [User Authenticator #1/INFO]: UUID of player Steve is 5627dd98-e6be-3c21-b8a8-e92344183641',
				'[12:00:01] [Server thread/INFO]: <Steve> hi',
			]);
			vi.advanceTimersByTime(1000);

			expect(pictures.loggedIn).not.toHaveBeenCalled();
			expect(pictures.forChat).not.toHaveBeenCalled();
			expect(posts[0]!.avatarUrl).toBe(generated('Steve'));
		});

		it('forgets them all when the server starts or stops', () => {
			const { bridge, pictures } = withPictures();
			bridge.onLines([
				'[12:00:00] [Server thread/INFO]: Stopping server',
				'[12:01:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"',
			]);
			vi.advanceTimersByTime(1000);

			expect(pictures.clear).toHaveBeenCalledTimes(2);
		});

		it("hands on changed names with the UUID they logged in with this run, whatever the name's case", () => {
			const { bridge, pictures } = withPictures();
			bridge.onLines([`[12:00:00] [User Authenticator #1/INFO]: UUID of player Steve is ${STEVE}`]);
			vi.advanceTimersByTime(1000);

			bridge.onLinkChanged(['STEVE', 'Alex']);

			expect(pictures.changed).toHaveBeenCalledWith('STEVE', STEVE);
			expect(pictures.changed).toHaveBeenCalledWith('Alex', undefined);
		});
	});

	describe('`!link` lines', () => {
		const STEVE = '00000000-0000-4000-8000-000000000001';
		function paired(onlineMode = true) {
			const report = vi.fn<(link: LinkReport) => void>();
			return { report, ...setup({ link: { report, onlineMode: () => onlineMode } }) };
		}

		it('posts them as chat, with the player and picture, until the bridge is paired', () => {
			const { bridge, posts } = setup();
			bridge.onLines(fixture('vanilla-synthetic-link.log').split('\n'));
			vi.advanceTimersByTime(1000);
			expect(
				posts.filter(({ username }) => username !== 'Survival').map(({ username, content }) => [username, content]),
			).toEqual([
				['Steve', '!link 482913'],
				['Steve', '!link 48291'],
				['Steve', '!linking my base later'],
				['Steve', '\\<Alex\\> !link 111111'],
				['Alex', '!link 000001'],
			]);
			expect(posts.find(({ content }) => content === '!link 482913')?.avatarUrl).toBe(
				posts.find(({ content }) => content === '!linking my base later')?.avatarUrl,
			);
		});

		it('reports a code with the UUID from this run and online-mode once paired, and never posts a `!link` line', () => {
			const { bridge, posts, report } = paired();
			bridge.onLines(fixture('vanilla-synthetic-link.log').split('\n'));
			vi.advanceTimersByTime(1000);
			expect(report.mock.calls).toEqual([
				[{ player: 'Steve', code: '482913', uuid: STEVE, onlineMode: true }],
				[{ player: 'Alex', code: '000001', uuid: undefined, onlineMode: true }],
			]);
			expect(posts.map(({ content }) => content)).toEqual([
				'🟢 **Survival** is up (started in 4.2 s)',
				'➕ **Steve** joined',
				'!linking my base later',
				'\\<Alex\\> !link 111111',
				'➖ **Steve** left',
			]);
		});

		it('keeps a `!link` sent with `/me` or `/say` out of Discord once paired, without reporting it', () => {
			const lines = [
				'[12:00:00] [Server thread/INFO]: * Steve !link 482913',
				'[12:00:01] [Server thread/INFO]: [Steve] !link 482913',
				'[12:00:02] [Server thread/INFO]: * Steve waves',
			];
			const unpaired = setup();
			unpaired.bridge.onLines(lines);
			vi.advanceTimersByTime(1000);
			expect(unpaired.posts.map(({ content }) => content)).toEqual(['_!link 482913_', '📢 !link 482913', '_waves_']);

			const { bridge, posts, report } = paired();
			bridge.onLines(lines);
			vi.advanceTimersByTime(1000);
			expect(posts.map(({ content }) => content)).toEqual(['_waves_']);
			expect(report).not.toHaveBeenCalled();
		});

		it('passes on online-mode as the caller reads it', () => {
			const { bridge, report } = paired(false);
			bridge.onLines(['[12:00:00] [Server thread/INFO]: <Steve> !link 482913']);
			vi.advanceTimersByTime(1000);
			expect(report).toHaveBeenCalledWith({ player: 'Steve', code: '482913', uuid: undefined, onlineMode: false });
		});

		it('reports no UUID from before the server restarted', () => {
			const { bridge, report } = paired();
			bridge.onLines([
				`[12:00:00] [User Authenticator #1/INFO]: UUID of player Steve is ${STEVE}`,
				'[12:01:00] [Server thread/INFO]: Stopping server',
				'[12:02:00] [Server thread/INFO]: Done (4.2s)! For help, type "help"',
				'[12:03:00] [Server thread/INFO]: <Steve> !link 482913',
			]);
			vi.advanceTimersByTime(1000);
			expect(report).toHaveBeenCalledWith(expect.objectContaining({ uuid: undefined }));
		});

		it('matches the UUID to the player without case', () => {
			const { bridge, report } = paired();
			bridge.onLines([
				`[12:00:00] [User Authenticator #1/INFO]: UUID of player steve is ${STEVE}`,
				'[12:03:00] [Server thread/INFO]: <Steve> !link 482913',
			]);
			vi.advanceTimersByTime(1000);
			expect(report).toHaveBeenCalledWith(expect.objectContaining({ player: 'Steve', uuid: STEVE }));
		});

		it('never reports a code from the backlog, which may be long used, but keeps its UUIDs', () => {
			const { bridge, report } = paired();
			bridge.onBacklog(fixture('vanilla-synthetic-link.log'));
			expect(report).not.toHaveBeenCalled();
			bridge.onLines(['[13:05:00] [Server thread/INFO]: <Steve> !link 482913']);
			vi.advanceTimersByTime(1000);
			expect(report).toHaveBeenCalledWith({ player: 'Steve', code: '482913', uuid: STEVE, onlineMode: true });
		});
	});

	it('posts an error with its stack trace once the log goes quiet', () => {
		const { bridge, posts } = setup();
		bridge.onLines([
			'[12:00:00] [Server thread/ERROR]: Encountered an unexpected exception',
			'java.lang.IllegalStateException: boom',
		]);
		expect(posts).toEqual([]);
		bridge.onLines(['\tat net.minecraft.server.MinecraftServer.run(MinecraftServer.java:1)']);
		vi.advanceTimersByTime(999);
		expect(posts).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(posts).toHaveLength(1);
		expect(posts[0]).toMatchObject({ webhook: ALERTS, username: 'Survival', droppable: false });
		expect(posts[0]!.content).toContain('java.lang.IllegalStateException: boom\n\tat net.minecraft');
	});

	it('holds back a repeated error and posts the count in the summary', () => {
		const gate = createAlertGate(DEFAULT_ALERT_GATE);
		const { bridge, posts } = setup({ gate });
		for (let i = 0; i < 3; i++) bridge.onLines([`[12:00:0${i}] [Server thread/ERROR]: Same thing broke`]);
		bridge.flush();
		expect(posts).toHaveLength(1);
		vi.advanceTimersByTime(DEFAULT_ALERT_GATE.dedupeWindowMs);
		bridge.postSummaries();
		expect(posts).toHaveLength(2);
		expect(posts[1]).toMatchObject({ webhook: ALERTS, droppable: false });
		expect(posts[1]!.content).toContain('Error repeated 2 more times: `Same thing broke`');
	});

	it('posts no summary when there is nothing to report', () => {
		const { bridge, posts } = setup();
		bridge.postSummaries();
		expect(posts).toEqual([]);
	});

	it("leaves out what the config's ignore patterns match", () => {
		const { bridge, posts } = setup({ config: { ...config, ignore: [...config.ignore, /Known harmless/] } });
		bridge.onLines(['[12:00:00] [Server thread/ERROR]: Known harmless thing']);
		bridge.flush();
		expect(posts).toEqual([]);
	});

	it('learns from the backlog whether the server is up, without posting it', () => {
		const { bridge, posts, log } = setup();
		bridge.onBacklog(fixture('vanilla-26.3-startup.log'));
		expect(log).toHaveBeenLastCalledWith('the existing log says Survival is up');
		bridge.onBacklog(fixture('vanilla-26.3-stopping.log'));
		expect(log).toHaveBeenLastCalledWith('the existing log says Survival is stopped');
		bridge.onBacklog('');
		expect(log).toHaveBeenLastCalledWith('no start or stop in the existing log yet');
		expect(posts).toEqual([]);
	});

	it('posts at most one read error alert per 10 minutes, logging every one', () => {
		const { bridge, posts, log } = setup();
		const eacces = Object.assign(new Error('EACCES'), { code: 'EACCES' });
		bridge.onReadError(eacces);
		vi.advanceTimersByTime(60_000);
		bridge.onReadError(eacces);
		expect(posts).toHaveLength(1);
		expect(log).toHaveBeenCalledTimes(2);
		vi.advanceTimersByTime(9 * 60_000);
		bridge.onReadError(eacces);
		expect(posts).toHaveLength(2);
	});

	it('reports repeats still inside their window in the final summary', () => {
		const { bridge, posts } = setup();
		bridge.onLines(['[12:00:00] [Server thread/ERROR]: Same thing broke']);
		bridge.onLines(['[12:00:01] [Server thread/ERROR]: Same thing broke']);
		bridge.flush();
		bridge.postSummaries();
		expect(posts).toHaveLength(1);
		bridge.postSummaries({ final: true });
		expect(posts).toHaveLength(2);
		expect(posts[1]!.content).toContain('repeated 1 more time');
	});

	it('logs a failure while handling lines instead of throwing, and goes on', () => {
		const log = vi.fn<(message: string) => void>();
		const send = vi.fn().mockImplementationOnce(() => {
			throw new Error('sender broke');
		});
		const bridge = createBridge({ config, sender: { send }, log });
		expect(() =>
			bridge.onLines(['[12:00:00] [Server thread/INFO]: <Steve> one', '[12:00:01] [Server thread/INFO]: <Steve> two']),
		).not.toThrow();
		bridge.flush();
		expect(log).toHaveBeenCalledWith(expect.stringContaining('sender broke'));
		expect(send).toHaveBeenCalledTimes(2);
	});

	it('escapes Markdown in the server name', () => {
		const { bridge, posts } = setup({ config: { ...config, serverName: 'My_SMP_' } });
		bridge.onLines(['[12:00:00] [Server thread/INFO]: Stopping server']);
		bridge.flush();
		expect(posts[0]!.content).toBe('🔴 **My\\_SMP\\_** is stopping');
		expect(posts[0]!.username).toBe('My_SMP_');
	});

	it('posts a crash report as an alert, and a crash loop once with a count', () => {
		const { bridge, posts } = setup();
		const report = fixture('vanilla-synthetic-crash-report.txt');
		bridge.onCrashReport('crash-2026-11-21_12.06.03-server.txt', report);
		bridge.onCrashReport('crash-2026-11-21_12.06.33-server.txt', report);
		expect(posts).toHaveLength(1);
		expect(posts[0]).toMatchObject({ webhook: ALERTS, username: 'Survival', droppable: false });
		expect(posts[0]!.content).toBe(
			[
				'⚠️ **Survival**: Crashed (FATAL)',
				'```',
				'Exception in server tick loop',
				'java.lang.IllegalStateException: Example failure',
				'\tat net.minecraft.server.MinecraftServer.tickServer(MinecraftServer.java:1000)',
				'\tat net.minecraft.server.MinecraftServer.runServer(MinecraftServer.java:900)',
				'\tat java.base/java.lang.Thread.run(Thread.java:1583)',
				'```',
				'Full report: `crash-2026-11-21_12.06.03-server.txt` in the crash-reports folder.',
			].join('\n'),
		);
		bridge.postSummaries({ final: true });
		expect(posts[1]!.content).toContain('Crashed repeated 1 more time: `Exception in server tick loop`');
	});

	it('still posts a crash report it could not make sense of', () => {
		const { bridge, posts } = setup();
		bridge.onCrashReport('crash-x-server.txt', '');
		expect(posts[0]!.content).toContain('A new crash report (no description in it)');
		expect(posts[0]!.content).toContain('`crash-x-server.txt`');
	});

	it('posts a crash-reports folder read error, rate-limited apart from the log', () => {
		const { bridge, posts } = setup({ config: { ...config, crashReportsDir: '/srv/crash-reports' } });
		const eacces = Object.assign(new Error('EACCES'), { code: 'EACCES' });
		bridge.onReadError(eacces);
		bridge.onCrashReportError(eacces);
		bridge.onCrashReportError(eacces);
		expect(posts.map(({ content }) => content)).toEqual([
			"⚠️ **Survival**: mcbridge can't read the server log (EACCES). Nothing is posted until it can.",
			"⚠️ **Survival**: mcbridge can't read the crash-reports folder (EACCES). Crashes aren't posted until it can.",
		]);
	});

	it('posts a log read error as an alert', () => {
		const { bridge, posts } = setup();
		bridge.onReadError(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }));
		expect(posts).toEqual([
			{
				webhook: ALERTS,
				username: 'Survival',
				droppable: false,
				content: "⚠️ **Survival**: mcbridge can't read the server log (EACCES). Nothing is posted until it can.",
			},
		]);
	});

	describe("the server's state for the bot (decision 0015)", () => {
		const line = (message: string) => `[12:00:00] [Server thread/INFO]: ${message}`;

		it('gives the state the existing log ends in, then each change, never the same twice', () => {
			const onState = vi.fn();
			const { bridge } = setup({ onState });
			bridge.onBacklog(
				[
					line('Done (4.2s)! For help, type "help"'),
					line('System chat: Steve joined the game'),
					line('System chat: Alex joined the game'),
					line('System chat: Alex left the game'),
				].join('\n'),
			);
			expect(onState.mock.calls).toEqual([[{ up: true, players: ['Steve'] }]]);

			bridge.onLines([
				line('System chat: Alex joined the game'),
				line('<Alex> hi'),
				line('System chat: Steve left the game'),
				line('Stopping server'),
			]);
			bridge.flush();
			expect(onState.mock.calls.slice(1)).toEqual([
				[{ up: true, players: ['Steve', 'Alex'] }],
				[{ up: true, players: ['Alex'] }],
				[{ up: false, players: [] }],
			]);
		});

		it('adds whether chat reaches the game when the game relay can tell, and reports again when it changes (decision 0018)', () => {
			const onState = vi.fn();
			let reaches: boolean | null = null;
			const game = {
				serverUp: vi.fn(async () => {}),
				serverDown: vi.fn(),
				isOn: vi.fn(() => true),
				reachesGame: vi.fn(() => reaches),
			};
			const { bridge } = setup({ onState, game });
			bridge.onBacklog(line('Done (4.2s)! For help, type "help"'));
			expect(onState.mock.lastCall).toEqual([{ up: true, players: [] }]);

			reaches = false;
			bridge.onReachChange();
			bridge.onReachChange();
			reaches = true;
			bridge.onReachChange();

			expect(onState.mock.calls.slice(1)).toEqual([
				[{ up: true, players: [], chat: false }],
				[{ up: true, players: [], chat: true }],
			]);
		});

		it("tells the game relay of a start before reporting it, so last run's answer isn't sent (decision 0018)", () => {
			const onState = vi.fn();
			let reaches: boolean | null = false;
			const game = {
				serverUp: vi.fn(async () => void (reaches = null)),
				serverDown: vi.fn(() => void (reaches = null)),
				isOn: vi.fn(() => true),
				reachesGame: vi.fn(() => reaches),
			};
			const { bridge } = setup({ onState, game });
			bridge.onCrashReport('crash-2026-12-04.txt', 'Description: Ticking entity\n');

			bridge.onLines([line('Done (4.2s)! For help, type "help"')]);
			bridge.flush();

			expect(onState.mock.lastCall).toEqual([{ up: true, players: [] }]);
		});

		it('says unknown when the existing log has no start or stop', () => {
			const onState = vi.fn();
			setup({ onState }).bridge.onBacklog(line('System chat: Steve joined the game'));
			expect(onState).toHaveBeenCalledExactlyOnceWith({ up: null, players: ['Steve'] });
		});

		it('takes a crash report as the server down, as a crash logs no stop', () => {
			const onState = vi.fn();
			const { bridge } = setup({ onState });
			bridge.onLines([line('Done (4.2s)! For help, type "help"'), line('System chat: Steve joined the game')]);
			bridge.flush();

			bridge.onCrashReport('crash-2026-12-02.txt', 'Description: Ticking entity\n');

			expect(onState.mock.lastCall).toEqual([{ up: false, players: [] }]);
		});
	});

	describe('two-way chat (the game relay)', () => {
		const START = '[12:00:00] [Server thread/INFO]: Done (8.123s)! For help, type "help"';
		const STOP = '[12:00:07] [Server thread/INFO]: Stopping server';

		function withGame(on = true) {
			const calls: string[] = [];
			const game = {
				serverUp: vi.fn(async () => void calls.push('up')),
				serverDown: vi.fn(() => void calls.push('down')),
				isOn: vi.fn(() => on),
			};
			return { ...setup({ game }), game, calls };
		}

		it('still connects and disconnects with start and stop turned off in the dashboard, posting neither', () => {
			const calls: string[] = [];
			const game = {
				serverUp: vi.fn(async () => void calls.push('up')),
				serverDown: vi.fn(() => void calls.push('down')),
				isOn: vi.fn(() => true),
			};
			const { bridge, posts } = setup({ game, hiddenPosts: () => new Set(['status'] as const) });

			bridge.onLines([START, STOP]);
			bridge.flush();

			expect(calls).toEqual(['up', 'down']);
			expect(posts).toEqual([]);
		});

		it('connects as the server starts and disconnects as it stops, saying in the stop message that chat waits', () => {
			const { bridge, posts, calls } = withGame();

			bridge.onLines([START, STOP]);
			bridge.flush();

			expect(calls).toEqual(['up', 'down']);
			expect(posts.at(-1)!.content).toBe(
				"🔴 **Survival** is stopping\nMessages sent here won't reach the game until it's back.",
			);
		});

		it('keeps the stop message as it was while two-way chat is off, or not set up', () => {
			const off = withGame(false);
			off.bridge.onLines([STOP]);
			off.bridge.flush();
			expect(off.posts.at(-1)!.content).toBe('🔴 **Survival** is stopping');

			const oneWay = setup();
			oneWay.bridge.onLines([STOP]);
			oneWay.bridge.flush();
			expect(oneWay.posts.at(-1)!.content).toBe('🔴 **Survival** is stopping');
		});

		it('connects at startup unless the existing log says the server is stopped', () => {
			const up = withGame();
			up.bridge.onBacklog(`${START}\n`);
			expect(up.calls).toEqual(['up']);

			const unknown = withGame();
			unknown.bridge.onBacklog('');
			expect(unknown.calls).toEqual(['up']);

			const stopped = withGame();
			stopped.bridge.onBacklog(`${START}\n${STOP}\n`);
			expect(stopped.calls).toEqual([]);
		});

		it('logs a start that fails, never letting it end the helper', async () => {
			const { bridge, game, log } = withGame();
			game.serverUp.mockRejectedValueOnce(new Error('bug'));

			bridge.onLines([START]);
			bridge.flush();
			await vi.advanceTimersByTimeAsync(0);

			expect(log).toHaveBeenCalledWith('starting two-way chat failed: Error: bug');
		});
	});

	it("uses the server's name and pictures as they are at each post, so settings from the bot apply at once", () => {
		const live: BridgeConfig = { ...config, avatars: { default: { kind: 'none' }, players: new Map() } };
		const posts: Post[] = [];
		const bridge = createBridge({ config: live, sender: { send: (post) => posts.push(post) }, log: vi.fn() });

		bridge.onLines(['[12:00:00] [Server thread/INFO]: <Steve> before']);
		bridge.flush();
		live.serverName = 'Creative';
		live.avatars = {
			default: { kind: 'none' },
			players: new Map([['steve', { kind: 'url', url: 'https://example.com/s.png' }]]),
		};
		bridge.onLines([
			'[12:00:01] [Server thread/INFO]: <Steve> after',
			'[12:00:02] [Server thread/INFO]: Stopping server',
		]);
		bridge.flush();

		expect(posts[0]!.avatarUrl).toBeUndefined();
		expect(posts[1]!.avatarUrl).toBe('https://example.com/s.png');
		expect(posts[2]!.content).toBe('🔴 **Creative** is stopping');
	});
});
