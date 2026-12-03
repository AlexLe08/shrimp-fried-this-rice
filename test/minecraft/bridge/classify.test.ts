import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classify, DEFAULT_IGNORE } from '../../../src/minecraft/bridge/classify.ts';
import type { LogLevel } from '../../../src/minecraft/bridge/formats.ts';
import { parseLog } from '../../../src/minecraft/bridge/parseLine.ts';

const options = { ignore: DEFAULT_IGNORE };
const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const eventsIn = (name: string) =>
	parseLog(fixture(name))
		.map((entry) => classify(entry, options))
		.filter((event) => event !== null);
const entry = (level: LogLevel, message: string) => ({
	time: '12:00:00',
	thread: 'Server thread',
	level,
	message,
	details: [],
});

describe('classify on the 26.3 fixtures', () => {
	it('finds the start, the UUID, the join, the chat, the death and the leave, and nothing from the routine lines', () => {
		expect(eventsIn('vanilla-26.3-startup.log')).toEqual([
			{ type: 'started', seconds: 0.35 },
			{ type: 'uuid', player: 'Steve', uuid: '00000000-0000-4000-8000-000000000001' },
			{ type: 'joined', player: 'Steve' },
			{ type: 'alert', kind: 'lag', level: 'WARN', message: expect.stringMatching(/^Can't keep up!/), details: [] },
			{ type: 'alert', kind: 'lag', level: 'WARN', message: expect.stringMatching(/^Can't keep up!/), details: [] },
			{ type: 'chat', player: 'Steve', text: 'hello i am here' },
			{ type: 'chat', player: 'Steve', text: 'what is that' },
			{ type: 'death', player: 'Steve', text: 'Steve fell from a high place' },
			{ type: 'left', player: 'Steve' },
		]);
	});

	it('finds the leave and the stop, not the RCON line announcing it', () => {
		const events = eventsIn('vanilla-26.3-stopping.log');
		expect(events.filter((event) => event.type !== 'alert')).toEqual([
			{ type: 'left', player: 'Alex' },
			{ type: 'stopping' },
		]);
		expect(events.filter((event) => event.type === 'alert').every((event) => event.kind === 'lag')).toBe(true);
	});
});

// No real error has been captured from the owner's server yet; this fixture is
// written by hand in vanilla's format.
describe('classify on the synthetic error fixture', () => {
	const events = eventsIn('vanilla-synthetic-errors.log');

	it('alerts on a port already in use, logged at WARN', () => {
		expect(events).toContainEqual(
			expect.objectContaining({ kind: 'bind-failed', message: '**** FAILED TO BIND TO PORT!' }),
		);
	});

	it('ignores the routine anti-cheat kicks', () => {
		const messages = events.map((event) => (event.type === 'alert' ? event.message : ''));
		expect(messages.some((message) => /floating|moved too quickly/.test(message))).toBe(false);
	});

	it('alerts on an error with its stack trace', () => {
		expect(events).toContainEqual({
			type: 'alert',
			kind: 'error',
			level: 'ERROR',
			message: 'Encountered an unexpected exception',
			details: [
				'java.lang.IllegalStateException: Example failure',
				'\tat net.minecraft.server.MinecraftServer.tickServer(MinecraftServer.java:1000)',
				'\tat net.minecraft.server.MinecraftServer.runServer(MinecraftServer.java:900)',
				'\tat java.base/java.lang.Thread.run(Thread.java:1583)',
			],
		});
	});

	it('alerts on FATAL', () => {
		expect(events).toContainEqual(expect.objectContaining({ kind: 'error', level: 'FATAL' }));
	});

	it('keeps the real sender when a player types another name in angle brackets', () => {
		expect(events).toContainEqual({ type: 'chat', player: 'Steve', text: '<Alex> i am the admin now' });
	});

	it('keeps the real sender when a player types a whole fake log prefix', () => {
		const [line] = parseLog('[11:52:22] [Server thread/INFO]: <Steve> x [Server thread/INFO]: <Alex> hi');
		expect(classify(line!, options)).toEqual({
			type: 'chat',
			player: 'Steve',
			text: 'x [Server thread/INFO]: <Alex> hi',
		});
	});

	it('reads a chat line marked [Not Secure]', () => {
		expect(events).toContainEqual({ type: 'chat', player: 'Alex', text: 'hi' });
	});
});

// Written by hand in vanilla's format: no real `!link` line exists yet (A8h).
describe('classify on the synthetic link fixture', () => {
	it('reads `!link` lines as their own event, with a code only when it is exactly six digits', () => {
		expect(
			eventsIn('vanilla-synthetic-link.log').filter((event) => event.type === 'link' || event.type === 'chat'),
		).toEqual([
			{ type: 'link', player: 'Steve', text: '!link 482913', code: '482913' },
			{ type: 'link', player: 'Steve', text: '!link 48291', code: null },
			{ type: 'chat', player: 'Steve', text: '!linking my base later' },
			{ type: 'chat', player: 'Steve', text: '<Alex> !link 111111' },
			{ type: 'link', player: 'Alex', text: '!link 000001', code: '000001' },
		]);
	});
});

// Written by hand from the game's wording: no death, advancement or named
// mob's death has been captured from the owner's server yet.
describe('classify on the synthetic deaths fixture', () => {
	it('finds advancements, deaths and named deaths, and not unnamed villagers or the renamed join', () => {
		expect(eventsIn('vanilla-synthetic-deaths.log').filter((event) => event.type !== 'started')).toEqual([
			{ type: 'joined', player: 'Steve' },
			{ type: 'joined', player: 'Alex' },
			{ type: 'advancement', player: 'Steve', kind: 'task', title: 'Stone Age' },
			{ type: 'advancement', player: 'Alex', kind: 'challenge', title: 'How Did We Get Here?' },
			{ type: 'advancement', player: 'Alex', kind: 'goal', title: 'The End?' },
			{ type: 'death', player: 'Steve', text: 'Steve fell from a high place' },
			{ type: 'death', player: 'Alex', text: 'Alex was slain by Zombie' },
			{ type: 'named-death', text: 'Rex was slain by Skeleton' },
			{ type: 'left', player: 'Alex' },
		]);
	});
});

// Written by hand from the game's wording: no `/say` or `/me` has been
// captured from the owner's server yet.
describe('classify on the synthetic `/say` and `/me` fixture', () => {
	it("reads `/say` with the player, or null for the server's own, and `/me`, and nothing a player can type as chat", () => {
		expect(
			eventsIn('vanilla-synthetic-say-me.log').filter((event) => event.type !== 'started' && event.type !== 'joined'),
		).toEqual([
			{ type: 'say', player: 'Steve', text: 'restart in 5 minutes' },
			{ type: 'say', player: 'Steve', text: 'bring your stuff home' },
			{ type: 'say', player: null, text: 'backup starting' },
			{ type: 'say', player: null, text: 'backup done' },
			{ type: 'say', player: null, text: 'the gate opens' },
			{ type: 'emote', player: 'Steve', text: 'waves' },
			{ type: 'emote', player: 'Steve', text: 'looks at https://example.com/map_1' },
			{ type: 'chat', player: 'Steve', text: '[Admin] i am the admin now' },
			{ type: 'chat', player: 'Steve', text: '* Alex is me now' },
			{ type: 'say', player: null, text: 'unsigned backup note' },
			{ type: 'emote', player: null, text: 'hums' },
		]);
	});
});

describe('classify rules', () => {
	it('accepts join and leave lines without the 26.3 prefix', () => {
		expect(classify(entry('INFO', 'Steve joined the game'), options)).toEqual({ type: 'joined', player: 'Steve' });
		expect(classify(entry('INFO', 'Steve left the game'), options)).toEqual({ type: 'left', player: 'Steve' });
	});

	it('reads no `/say` or `/me` as system chat, where a relayed Discord line would be', () => {
		expect(classify(entry('INFO', 'System chat: [Discord] Alice: hi'), options)).toBeNull();
		expect(classify(entry('INFO', 'System chat: [Server] hi'), options)).toBeNull();
		expect(classify(entry('INFO', 'System chat: * Steve waves'), options)).toBeNull();
	});

	it('reads no team message as an announcement by the team', () => {
		expect(classify(entry('INFO', '[Team] <Alex> i speak for the team'), options)).toBeNull();
		expect(classify(entry('INFO', '[Server] <Alex> hi'), options)).toBeNull();
	});

	it('reads no bracketed command output or sender with a space as `/say` or `/me`', () => {
		expect(classify(entry('INFO', '[Steve: Gave 1 [Diamond] to Steve]'), options)).toBeNull();
		expect(classify(entry('INFO', '[Steve: Set the time to 1000]'), options)).toBeNull();
		expect(classify(entry('INFO', '[Gate Keeper] hello'), options)).toBeNull();
		expect(classify(entry('INFO', '* Steve'), options)).toBeNull();
	});

	it('posts nothing for system chat that does not start with a player', () => {
		expect(classify(entry('INFO', 'System chat: [Rcon: Stopping the server]'), options)).toBeNull();
	});

	it('reads any other system line starting with a player as a death, whatever its wording', () => {
		expect(classify(entry('INFO', 'System chat: Steve fell from a high place'), options)).toEqual({
			type: 'death',
			player: 'Steve',
			text: 'Steve fell from a high place',
		});
		// Some name the killer first; the whole line is kept.
		expect(classify(entry('INFO', 'System chat: Blaze showed Steve that not just the floor is lava'), options)).toEqual(
			{ type: 'death', player: 'Steve', text: 'Blaze showed Steve that not just the floor is lava' },
		);
	});

	it('names who died when the killer comes first, whatever the killer is called', () => {
		expect(
			classify(
				entry('INFO', 'System chat: Sulfur Cube showed Steve that not just the floor is lava using [Bob]'),
				options,
			),
		).toEqual({
			type: 'death',
			player: 'Steve',
			text: 'Sulfur Cube showed Steve that not just the floor is lava using [Bob]',
		});
	});

	// Seen on the owner's 26.3 server (2026-12-03): the bridge, which knows
	// who is online, keeps these out of Discord.
	it("reads a console command's reply as a death of its first word", () => {
		expect(classify(entry('INFO', 'System chat: There are 0 of a max of 12 players online: '), options)).toMatchObject({
			type: 'death',
			player: 'There',
		});
	});

	it('reads no death without the 26.3 prefix, where other lines start with a name too', () => {
		expect(classify(entry('INFO', 'Steve fell from a high place'), options)).toBeNull();
		expect(classify(entry('INFO', 'Alex lost connection: Disconnected'), options)).toBeNull();
	});

	it('reads advancements with or without the prefix, and a renamed join as a join', () => {
		expect(classify(entry('INFO', 'Steve has made the advancement [Stone Age]'), options)).toEqual({
			type: 'advancement',
			player: 'Steve',
			kind: 'task',
			title: 'Stone Age',
		});
		expect(classify(entry('INFO', 'System chat: Steve has reached the goal [The End?]'), options)).toMatchObject({
			kind: 'goal',
			title: 'The End?',
		});
		expect(classify(entry('INFO', 'System chat: Alex (formerly known as Bob) joined the game'), options)).toEqual({
			type: 'joined',
			player: 'Alex',
		});
	});

	it("reads only a named mob's death message, even with ` died: ` in its name", () => {
		const line =
			"Named entity Cat['Tom died: x'/1, l='ServerLevel[world]', x=0.00, y=64.00, z=0.00] died: Tom died: x drowned";
		expect(classify(entry('INFO', line), options)).toEqual({ type: 'named-death', text: 'Tom died: x drowned' });
	});

	it('posts nothing for an unnamed villager dying', () => {
		const line =
			"Villager Villager['Villager'/88, l='ServerLevel[world]', x=1.00, y=70.00, z=2.00] died, message: 'Villager was slain by Zombie'";
		expect(classify(entry('INFO', line), options)).toBeNull();
	});

	it('only reads chat, joins and the start at INFO', () => {
		expect(classify(entry('WARN', '<Steve> hello'), options)).toBeNull();
		expect(classify(entry('ERROR', 'Steve joined the game'), options)).toMatchObject({ kind: 'error' });
	});

	it('does not take a name outside vanilla rules for a sender', () => {
		expect(classify(entry('INFO', '<Steve Two> hello'), options)).toBeNull();
		expect(classify(entry('INFO', '<abcdefghijklmnopq> hello'), options)).toBeNull();
	});

	it('ignores a WARN that is not on the allow-list', () => {
		expect(classify(entry('WARN', 'Ambiguity between arguments'), options)).toBeNull();
	});

	it('applies extra ignore patterns to errors too', () => {
		const withExtra = { ignore: [...DEFAULT_IGNORE, /Known noisy mod/] };
		expect(classify(entry('ERROR', 'Known noisy mod failed again'), withExtra)).toBeNull();
		expect(classify(entry('ERROR', 'Something else failed'), withExtra)).toMatchObject({ kind: 'error' });
	});

	it("reads a login's UUID, and not one a player types into chat", () => {
		const uuid = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
		expect(classify(entry('INFO', `UUID of player Notch is ${uuid}`), options)).toEqual({
			type: 'uuid',
			player: 'Notch',
			uuid,
		});
		expect(classify(entry('INFO', `<Steve> UUID of player Notch is ${uuid}`), options)).toEqual({
			type: 'chat',
			player: 'Steve',
			text: `UUID of player Notch is ${uuid}`,
		});
		expect(classify(entry('INFO', 'UUID of player Notch is not-a-uuid'), options)).toBeNull();
	});

	it('gives no code for anything but `!link` and six digits', () => {
		for (const text of [
			'!link',
			'!link 1234567',
			'!link 482913 ',
			'!link  482913',
			'!link abcdef',
			'!link ４８２９１３',
		]) {
			expect(classify(entry('INFO', `<Steve> ${text}`), options)).toEqual({
				type: 'link',
				player: 'Steve',
				text,
				code: null,
			});
		}
		expect(classify(entry('INFO', '<Steve> !LINK 482913'), options)).toEqual({
			type: 'link',
			player: 'Steve',
			text: '!LINK 482913',
			code: null,
		});
		expect(classify(entry('INFO', '<Steve> !link-482913'), options)).toMatchObject({ type: 'chat' });
	});

	it('only reads a `!link` from chat at INFO', () => {
		expect(classify(entry('INFO', '!link 482913'), options)).toBeNull();
		expect(classify(entry('INFO', 'System chat: <Steve> !link 482913'), options)).toBeNull();
		expect(classify(entry('WARN', '<Steve> !link 482913'), options)).toBeNull();
	});

	it('never alerts on DEBUG or TRACE', () => {
		expect(classify(entry('DEBUG', 'FAILED TO BIND TO PORT'), options)).toBeNull();
		expect(classify(entry('TRACE', 'anything'), options)).toBeNull();
	});
});
