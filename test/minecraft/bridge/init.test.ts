import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { weakPasswordReason } from '../../../src/minecraft/bridge/gameRelay.ts';
import {
	askYesNo,
	findServer,
	newRconPassword,
	rconState,
	runInit,
	setLogPath,
	turnOnRcon,
	type InitIo,
} from '../../../src/minecraft/bridge/init.ts';
import { newBridgeSecret } from '../../../src/minecraft/bridge/seal.ts';
import { parseProperties, serverSettings } from '../../../src/minecraft/bridge/serverProperties.ts';

const CHAT = 'https://discord.com/api/webhooks/123/chat-token';
const ALERTS = 'https://discord.com/api/webhooks/456/alerts_token';
const GOOD_PASSWORD = 'Xk3-p9Qz_Lw7Rt2v';
const bytes = (text: string) => Buffer.from(text, 'latin1');

describe('findServer', () => {
	const files =
		(...paths: string[]) =>
		(path: string) =>
			paths.includes(path);

	it('finds the log and server.properties in the folder itself', () => {
		const found = findServer('/mc', files(join('/mc', 'server.properties'), join('/mc', 'logs', 'latest.log')));
		expect(found).toEqual({
			dir: '/mc',
			logPath: join('/mc', 'logs', 'latest.log'),
			propertiesPath: join('/mc', 'server.properties'),
			logExists: true,
			propertiesExists: true,
		});
	});

	it('finds them in a Docker data folder when the folder itself has neither', () => {
		const found = findServer('/srv/mc', files(join('/srv/mc', 'data', 'server.properties')));
		expect(found).toMatchObject({
			dir: join('/srv/mc', 'data'),
			logPath: join('/srv/mc', 'data', 'logs', 'latest.log'),
			logExists: false,
			propertiesExists: true,
		});
	});

	it('prefers the folder itself over its data folder', () => {
		const found = findServer('/mc', files(join('/mc', 'logs', 'latest.log'), join('/mc', 'data', 'server.properties')));
		expect(found?.dir).toBe('/mc');
	});

	it('finds nothing in a folder with neither', () => {
		expect(findServer('/elsewhere', files())).toBeNull();
	});
});

describe('rconState', () => {
	it('is on with RCON enabled and a password the helper accepts', () => {
		expect(rconState(bytes(`enable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`))).toEqual({ kind: 'on' });
	});

	it('is off when enable-rcon is missing or false, or the password is empty', () => {
		expect(rconState(bytes('motd=hi\n'))).toEqual({ kind: 'off', why: 'enable-rcon is off' });
		expect(rconState(bytes(`enable-rcon=false\nrcon.password=${GOOD_PASSWORD}\n`))).toMatchObject({ kind: 'off' });
		expect(rconState(bytes('enable-rcon=true\nrcon.password=\n'))).toEqual({
			kind: 'off',
			why: 'rcon.password is empty',
		});
	});

	it('is off with a password the helper refuses, giving its reason but not the password', () => {
		const state = rconState(bytes('enable-rcon=true\nrcon.password=minecraft123\n'));
		expect(state).toEqual({ kind: 'off', why: "rcon.password is too easy to guess (it's built from common words)" });
	});

	it('reports a port that cannot be one, and a file Java would refuse', () => {
		expect(rconState(bytes(`enable-rcon=true\nrcon.password=${GOOD_PASSWORD}\nrcon.port=70000\n`))).toEqual({
			kind: 'bad-port',
		});
		expect(rconState(bytes('motd=\\uZZZZ\n'))).toMatchObject({ kind: 'malformed' });
	});

	it("doesn't quote a malformed escape, which may be in the password", () => {
		const state = rconState(bytes('enable-rcon=true\nrcon.password=ab\\uQ7x9\n'));
		expect(state).toEqual({ kind: 'malformed', why: 'a \\u escape in it is malformed' });
	});
});

describe('newRconPassword', () => {
	it('makes 24 characters the helper accepts and server.properties needs no escape for', () => {
		const password = newRconPassword();
		expect(password).toMatch(/^[A-Za-z0-9_-]{24}$/);
		expect(weakPasswordReason(password)).toBeNull();
	});

	it('tries again if the random bytes make one the helper would refuse', () => {
		const random = vi
			.fn<(size: number) => Buffer>()
			.mockReturnValueOnce(Buffer.alloc(18))
			.mockReturnValueOnce(Buffer.from('0123456789abcdefgh'));
		expect(newRconPassword(random)).toBe(Buffer.from('0123456789abcdefgh').toString('base64url'));
		expect(random).toHaveBeenCalledTimes(2);
	});
});

describe('turnOnRcon', () => {
	const settingsOf = (text: string) => serverSettings(parseProperties(text)).rcon;

	it('replaces the lines where they stand, keeping comments, order and other keys', () => {
		const text = [
			'#Minecraft server properties',
			'#Tue Dec 01 12:00:00 EST 2026',
			'enable-rcon=false',
			'motd=A Minecraft Server',
			'rcon.password=',
			'rcon.port=25575',
			'',
		].join('\n');
		expect(turnOnRcon(text, GOOD_PASSWORD)).toBe(
			[
				'#Minecraft server properties',
				'#Tue Dec 01 12:00:00 EST 2026',
				'enable-rcon=true',
				'motd=A Minecraft Server',
				`rcon.password=${GOOD_PASSWORD}`,
				'rcon.port=25575',
				'',
			].join('\n'),
		);
	});

	it('adds missing keys at the end with the file’s own line endings', () => {
		expect(turnOnRcon('motd=hi\r\npvp=true\r\n', GOOD_PASSWORD)).toBe(
			`motd=hi\r\npvp=true\r\nenable-rcon=true\r\nrcon.password=${GOOD_PASSWORD}\r\n`,
		);
		expect(turnOnRcon('motd=hi', GOOD_PASSWORD)).toBe(`motd=hi\nenable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
		expect(turnOnRcon('', GOOD_PASSWORD)).toBe(`enable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
	});

	it('replaces every line setting a key, so a later duplicate cannot win', () => {
		const result = turnOnRcon('enable-rcon=false\nenable-rcon = false\n', GOOD_PASSWORD);
		expect(result).toBe(`enable-rcon=true\nenable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
	});

	it('replaces a value continued over several lines as one', () => {
		const result = turnOnRcon('rcon.password=abc\\\n  def\nmotd=hi\n', GOOD_PASSWORD);
		expect(result).toBe(`rcon.password=${GOOD_PASSWORD}\nmotd=hi\nenable-rcon=true\n`);
	});

	it('leaves commented-out settings and lookalike keys alone', () => {
		const result = turnOnRcon('#enable-rcon=false\nenable-rcon.x=1\n', GOOD_PASSWORD);
		expect(result).toBe(`#enable-rcon=false\nenable-rcon.x=1\nenable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
	});

	it('keeps a comment ending in a backslash, which never continues', () => {
		const result = turnOnRcon('#world in C:\\\nenable-rcon=false\nmotd=x\n', GOOD_PASSWORD);
		expect(result).toBe(`#world in C:\\\nenable-rcon=true\nmotd=x\nrcon.password=${GOOD_PASSWORD}\n`);
	});

	it('gives back every other byte unchanged, whatever the encoding', () => {
		const utf8 = Buffer.from('motd=Café ☕\nenable-rcon=false\n', 'utf8');
		const out = Buffer.from(turnOnRcon(utf8.toString('latin1'), GOOD_PASSWORD), 'latin1');
		expect(out.toString('utf8')).toBe(`motd=Café ☕\nenable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
	});

	it('leaves a file the helper then accepts', () => {
		expect(settingsOf(turnOnRcon('enable-rcon=false\nrcon.password=short\n', GOOD_PASSWORD))).toEqual({
			enabled: true,
			port: 25575,
			password: GOOD_PASSWORD,
		});
	});
});

describe('setLogPath', () => {
	const config = (logPath: string) => `${JSON.stringify({ serverName: 'Survival', logPath, webhooks: {} }, null, 2)}\n`;

	it('fills in the empty logPath the dashboard hands out, keeping key order', () => {
		const result = setLogPath(config(''), '/cfg', '/mc/logs/latest.log');
		expect(result).toEqual({ kind: 'written', text: config('/mc/logs/latest.log') });
	});

	it('adds logPath when it is missing, and reads a byte order mark', () => {
		const result = setLogPath('\uFEFF{"serverName":"Survival"}', '/cfg', '/mc/logs/latest.log');
		expect(result).toEqual({
			kind: 'written',
			text: `${JSON.stringify({ serverName: 'Survival', logPath: '/mc/logs/latest.log' }, null, 2)}\n`,
		});
	});

	it('changes nothing when logPath already names the file, relative to the config', () => {
		expect(setLogPath(config('../mc/logs/latest.log'), '/cfg', '/mc/logs/latest.log')).toEqual({ kind: 'unchanged' });
	});

	it('asks before replacing a logPath that names another file', () => {
		expect(setLogPath(config('/old/latest.log'), '/cfg', '/mc/logs/latest.log')).toEqual({
			kind: 'differs',
			current: '/old/latest.log',
		});
		expect(setLogPath(config('/old/latest.log'), '/cfg', '/mc/logs/latest.log', true)).toEqual({
			kind: 'written',
			text: config('/mc/logs/latest.log'),
		});
	});

	it('refuses text that is not a JSON object, without quoting it', () => {
		expect(setLogPath('{"webhooks": secret-token', '/cfg', '/x')).toEqual({ kind: 'invalid', why: "isn't valid JSON" });
		expect(setLogPath('[]', '/cfg', '/x')).toEqual({ kind: 'invalid', why: "isn't a JSON object" });
	});
});

describe('runInit', () => {
	let dir: string;
	let lines: string[];
	let answers: boolean[];
	let questions: string[];
	const io: InitIo = {
		print: (line) => lines.push(line),
		confirm: (question) => {
			questions.push(question);
			return Promise.resolve(answers.shift() ?? false);
		},
	};
	const output = () => lines.join('\n');

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'mcbridge-init-'));
		lines = [];
		answers = [];
		questions = [];
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	async function server(at: string, properties: string | null, withLog = true): Promise<void> {
		await mkdir(join(at, 'logs'), { recursive: true });
		if (withLog) await writeFile(join(at, 'logs', 'latest.log'), '');
		if (properties !== null) await writeFile(join(at, 'server.properties'), properties);
	}

	async function pairedConfig(logPath = ''): Promise<string> {
		const path = join(dir, 'mcbridge.json');
		await writeFile(
			path,
			JSON.stringify({ serverName: 'Survival', logPath, webhooks: { chat: CHAT, alerts: ALERTS } }, null, 2),
		);
		return path;
	}

	it('fails, saying where it looked, when there is no server', async () => {
		expect(await runInit({ serverDir: dir }, io)).toBe(1);
		expect(output()).toContain(`No server.properties or logs/latest.log in ${dir}, or in its data folder`);
	});

	it('turns RCON on when told to, keeping a copy, and writes logPath into the config', async () => {
		const original = '#comment\nenable-rcon=false\nmotd=hi\n';
		await server(dir, original);
		const configPath = await pairedConfig();
		await chmod(configPath, 0o600);
		answers = [true];

		expect(await runInit({ serverDir: dir, configPath }, io)).toBe(0);

		expect(questions).toHaveLength(1);
		const properties = await readFile(join(dir, 'server.properties'), 'latin1');
		expect(properties).toMatch(/^#comment\nenable-rcon=true\nmotd=hi\nrcon\.password=[A-Za-z0-9_-]{24}\n$/);
		expect(rconState(Buffer.from(properties, 'latin1'))).toEqual({ kind: 'on' });
		expect(await readFile(join(dir, 'server.properties.bak'), 'latin1')).toBe(original);
		// The password goes in the file alone, never on screen (or in a log of it).
		const password = /rcon\.password=(.*)/.exec(properties)![1]!;
		expect(output()).not.toContain(password);
		expect(output()).toContain('next restarts');

		const config = JSON.parse(await readFile(configPath, 'utf8')) as { logPath: string };
		expect(config.logPath).toBe(join(dir, 'logs', 'latest.log'));
		expect((await stat(configPath)).mode & 0o777).toBe(0o600);
		expect(output()).toContain(
			'It is ready: start mcbridge with it (docs/MINECRAFT_BRIDGE.md, "5. Try it once by hand")',
		);
	});

	it('sends a paired config to two-way chat’s start step', async () => {
		await server(dir, `enable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
		const configPath = join(dir, 'mcbridge.json');
		await writeFile(
			configPath,
			JSON.stringify({
				serverName: 'Survival',
				logPath: '',
				webhooks: { chat: CHAT, alerts: ALERTS },
				bot: { url: 'https://dash.example/minecraft/', bridge: 'AAECAwQFBgcICQoLDA0ODw', secret: newBridgeSecret() },
			}),
		);
		expect(await runInit({ serverDir: dir, configPath }, io)).toBe(0);
		expect(output()).toContain('Two-way chat, "3. Start it and announce it"');
	});

	it('leaves server.properties alone when the answer is no', async () => {
		await server(dir, 'enable-rcon=false\n');
		expect(await runInit({ serverDir: dir }, io)).toBe(0);
		expect(await readFile(join(dir, 'server.properties'), 'utf8')).toBe('enable-rcon=false\n');
		expect(output()).toContain('RCON left as it is');
	});

	it('asks nothing when RCON already works, and prints the logPath line without a config', async () => {
		await server(join(dir, 'data'), `enable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
		expect(await runInit({ serverDir: dir }, io)).toBe(0);
		expect(questions).toEqual([]);
		expect(output()).toContain('RCON: on');
		expect(output()).toContain(`"logPath": ${JSON.stringify(join(dir, 'data', 'logs', 'latest.log'))}`);
	});

	it('says server.properties comes at the first start, and the log may too', async () => {
		await mkdir(join(dir, 'logs'));
		await writeFile(join(dir, 'logs', 'latest.log'), '');
		expect(await runInit({ serverDir: dir }, io)).toBe(0);
		expect(output()).toContain("doesn't exist yet. The server writes it when it first starts");
	});

	it('asks before replacing another logPath, and keeps it on no', async () => {
		await server(dir, `enable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
		const configPath = await pairedConfig('/old/logs/latest.log');
		const before = await readFile(configPath, 'utf8');
		expect(await runInit({ serverDir: dir, configPath }, io)).toBe(0);
		expect(questions).toEqual([expect.stringContaining('/old/logs/latest.log')]);
		expect(await readFile(configPath, 'utf8')).toBe(before);
	});

	it('lists what mcbridge would still refuse in the config', async () => {
		await server(dir, `enable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
		const configPath = join(dir, 'mcbridge.json');
		await writeFile(configPath, JSON.stringify({ serverName: 'Survival', logPath: '' }));
		expect(await runInit({ serverDir: dir, configPath }, io)).toBe(1);
		expect(output()).toContain('still has problems');
		expect(output()).toContain('"webhooks"');
	});

	it('fails on a config it cannot read', async () => {
		await server(dir, `enable-rcon=true\nrcon.password=${GOOD_PASSWORD}\n`);
		expect(await runInit({ serverDir: dir, configPath: join(dir, 'missing.json') }, io)).toBe(1);
		expect(output()).toContain("can't read");
	});
});

describe('askYesNo', () => {
	const ask = (input: PassThrough, onInterrupt = vi.fn()) => askYesNo('Go?', input, new PassThrough(), onInterrupt);

	it('takes y or yes, in any case, as yes, and anything else as no', async () => {
		for (const [typed, yes] of [
			['y', true],
			[' YES ', true],
			['n', false],
			['', false],
			['yep', false],
		] as const) {
			const input = new PassThrough();
			const answer = ask(input);
			input.write(`${typed}\n`);
			expect(await answer).toBe(yes);
		}
	});

	it('reads input that ends before an answer as no, without throwing', async () => {
		const input = new PassThrough();
		const answer = ask(input);
		input.end();
		expect(await answer).toBe(false);
	});

	it('reads input that has already ended as no', async () => {
		const input = new PassThrough();
		input.end();
		input.resume();
		await new Promise((resolveEnd) => input.once('end', resolveEnd));
		expect(await ask(input)).toBe(false);
	});
});
