// `npm run mcbridge -- init`: the setup steps people got wrong by hand (the
// plan's A8i). It finds the server's log and server.properties, offers to turn
// RCON on with a password the helper accepts, and writes logPath into the
// mcbridge.json the dashboard handed out.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig } from './config.ts';
import { weakPasswordReason } from './gameRelay.ts';
import { decodeServerProperties, parseProperties, serverSettings } from './serverProperties.ts';

export interface FoundServer {
	dir: string;
	logPath: string;
	propertiesPath: string;
	logExists: boolean;
	propertiesExists: boolean;
}

/**
 * The server's own folder, or the `data` folder inside it, as Docker images
 * such as itzg/minecraft-server mount it: the first holding server.properties
 * or logs/latest.log, or null.
 */
export function findServer(dir: string, exists: (path: string) => boolean = existsSync): FoundServer | null {
	for (const candidate of [dir, join(dir, 'data')]) {
		const logPath = join(candidate, 'logs', 'latest.log');
		const propertiesPath = join(candidate, 'server.properties');
		const logExists = exists(logPath);
		const propertiesExists = exists(propertiesPath);
		if (logExists || propertiesExists) {
			return { dir: candidate, logPath, propertiesPath, logExists, propertiesExists };
		}
	}
	return null;
}

export type RconState =
	{ kind: 'on' } | { kind: 'off'; why: string } | { kind: 'bad-port' } | { kind: 'malformed'; why: string };

/** Whether the helper could use RCON as the file stands, by the same rules it runs on. */
export function rconState(bytes: Uint8Array): RconState {
	let properties: Map<string, string>;
	try {
		properties = parseProperties(decodeServerProperties(bytes));
	} catch {
		// Not the parser's message: it quotes the bad escape, which may be in the password.
		return { kind: 'malformed', why: 'a \\u escape in it is malformed' };
	}
	const { rcon } = serverSettings(properties);
	if (!rcon.enabled) {
		if (rcon.reason === 'bad-port') return { kind: 'bad-port' };
		return { kind: 'off', why: rcon.reason === 'disabled' ? 'enable-rcon is off' : 'rcon.password is empty' };
	}
	const weak = weakPasswordReason(rcon.password);
	return weak ? { kind: 'off', why: `rcon.password is too easy to guess (${weak})` } : { kind: 'on' };
}

/** As docs/MINECRAFT_BRIDGE.md tells people to make one: 24 letters, digits, `-` and `_`, none needing an escape. */
export function newRconPassword(random: (size: number) => Buffer = randomBytes): string {
	for (;;) {
		const password = random(18).toString('base64url');
		// Random bytes almost never fail the rule, but the helper would refuse one that did.
		if (!weakPasswordReason(password)) return password;
	}
}

const LINE = /[^\r\n]*(?:\r\n|\r|\n|$)/g;

/**
 * The file with `enable-rcon=true` and the password: each line setting either
 * key is replaced where it stands, and a missing one added at the end, so
 * comments, order and the other keys stay as they were. The text is the file's
 * bytes as latin1, which gives each byte back unchanged whatever its encoding,
 * and only ASCII is written.
 */
export function turnOnRcon(text: string, password: string): string {
	const wanted = new Map([
		['enable-rcon', 'true'],
		['rcon.password', password],
	]);
	const lines = (text.match(LINE) ?? []).filter((line) => line !== '');
	const eol = /\r\n|\r|\n/.exec(text)?.[0] ?? '\n';
	const seen = new Set<string>();
	const out: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		// A line ending in an odd number of backslashes continues on the next,
		// but a comment never does, as for Java (and parseProperties).
		let end = i;
		const comment = /^[ \t\f]*[#!]/.test(lines[i]!);
		while (!comment && end + 1 < lines.length && /(?:^|[^\\])(?:\\\\)*\\$/.test(withoutEol(lines[end]!))) end++;
		const logical = lines
			.slice(i, end + 1)
			.map(withoutEol)
			.join('\n');
		const key = keyOf(logical);
		const value = key === undefined ? undefined : wanted.get(key);
		if (key !== undefined && value !== undefined) {
			seen.add(key);
			out.push(`${key}=${value}${eolOf(lines[end]!) || eol}`);
		} else {
			out.push(...lines.slice(i, end + 1));
		}
		i = end;
	}
	let result = out.join('');
	const missing = [...wanted].filter(([key]) => !seen.has(key));
	if (missing.length) {
		if (result !== '' && !/[\r\n]$/.test(result)) result += eol;
		result += missing.map(([key, value]) => `${key}=${value}${eol}`).join('');
	}
	return result;
}

function withoutEol(line: string): string {
	return line.replace(/[\r\n]+$/, '');
}

function eolOf(line: string): string {
	return /[\r\n]+$/.exec(line)?.[0] ?? '';
}

// The key as the server reads it; undefined for a comment, a blank line, or
// one Java would refuse (which isn't one of ours to replace).
function keyOf(logical: string): string | undefined {
	try {
		return parseProperties(logical).keys().next().value;
	} catch {
		return undefined;
	}
}

export type LogPathResult =
	| { kind: 'written'; text: string }
	| { kind: 'unchanged' }
	| { kind: 'differs'; current: string }
	| { kind: 'invalid'; why: string };

/**
 * The config's text with `logPath` set, keeping its other keys and their
 * order. One already naming another file isn't replaced unless `replace`.
 */
export function setLogPath(text: string, configDir: string, logPath: string, replace = false): LogPathResult {
	let raw: unknown;
	try {
		raw = JSON.parse(text.replace(/^﻿/, ''));
	} catch {
		// Not the parser's message: it quotes the text, which may hold a webhook's token.
		return { kind: 'invalid', why: "isn't valid JSON" };
	}
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		return { kind: 'invalid', why: "isn't a JSON object" };
	}
	const config = raw as Record<string, unknown>;
	const current = config['logPath'];
	if (typeof current === 'string' && current.trim() !== '') {
		if (resolve(configDir, current) === logPath) return { kind: 'unchanged' };
		if (!replace) return { kind: 'differs', current };
	}
	return { kind: 'written', text: `${JSON.stringify({ ...config, logPath }, null, 2)}\n` };
}

export interface InitIo {
	print(line: string): void;
	/** A yes or no question; anything but yes is no. */
	confirm(question: string): Promise<boolean>;
}

export interface InitOptions {
	/** The folder to look in, absolute. */
	serverDir: string;
	/** The mcbridge.json to write logPath into, absolute; unset, the line to paste is printed. */
	configPath?: string;
}

/** The whole command; resolves to its exit code. */
export async function runInit(options: InitOptions, io: InitIo): Promise<number> {
	const found = findServer(options.serverDir);
	if (!found) {
		io.print(
			`No server.properties or logs/latest.log in ${options.serverDir}, or in its data folder. Run this in the Minecraft server's folder, or name it with --server.`,
		);
		return 1;
	}
	io.print(`Minecraft server folder: ${found.dir}`);
	io.print(
		found.logExists
			? `Log: ${found.logPath}`
			: `Log: ${found.logPath} (doesn't exist yet: fine if the server has never started)`,
	);

	if (!(await checkRcon(found, io))) return 1;

	if (!options.configPath) {
		io.print('');
		io.print(`Put this in mcbridge.json (or run again with --config mcbridge.json to write it):`);
		io.print(`  "logPath": ${JSON.stringify(found.logPath)}`);
		return 0;
	}
	return writeLogPath(options.configPath, found.logPath, io);
}

async function checkRcon(found: FoundServer, io: InitIo): Promise<boolean> {
	io.print('');
	if (!found.propertiesExists) {
		io.print(
			`RCON: ${found.propertiesPath} doesn't exist yet. The server writes it when it first starts; run this again after that to turn RCON on for two-way chat.`,
		);
		return true;
	}
	let bytes: Buffer;
	try {
		bytes = await readFile(found.propertiesPath);
	} catch (error) {
		io.print(`RCON: can't read ${found.propertiesPath}: ${(error as Error).message}`);
		return false;
	}
	const state = rconState(bytes);
	switch (state.kind) {
		case 'on':
			io.print('RCON: on, with a password mcbridge accepts. Nothing to change.');
			return true;
		case 'bad-port':
			io.print(`RCON: rcon.port in ${found.propertiesPath} isn't a port (1 to 65535). Fix it by hand.`);
			return true;
		case 'malformed':
			io.print(`RCON: ${found.propertiesPath} can't be read as the server reads it (${state.why}). Fix it by hand.`);
			return true;
		case 'off':
			break;
	}
	io.print(`RCON: off for mcbridge: ${state.why}. Two-way chat (messages from Discord in game) needs it.`);
	const yes = await io.confirm(
		'Turn RCON on in server.properties, with a new random password? A copy of the file is kept as server.properties.bak.',
	);
	if (!yes) {
		io.print('RCON left as it is. docs/MINECRAFT_BRIDGE.md ("Turn on RCON") shows how to do it by hand.');
		return true;
	}
	const updated = Buffer.from(turnOnRcon(bytes.toString('latin1'), newRconPassword()), 'latin1');
	try {
		await copyFile(found.propertiesPath, `${found.propertiesPath}.bak`);
		// Written in place, not replaced, so the file keeps its owner and permissions.
		await writeFile(found.propertiesPath, updated);
	} catch (error) {
		io.print(`RCON: couldn't write ${found.propertiesPath}: ${(error as Error).message}`);
		io.print(`If it's damaged, ${found.propertiesPath}.bak is the copy made just before.`);
		return false;
	}
	const after = rconState(updated);
	if (after.kind === 'bad-port') {
		io.print(`RCON: turned on, but rcon.port in ${found.propertiesPath} isn't a port (1 to 65535). Fix it by hand.`);
		return true;
	}
	// The password isn't printed: mcbridge reads it from the file, and nothing else needs it.
	io.print('RCON: turned on, with a new password in server.properties.');
	io.print('It takes effect when the Minecraft server next restarts, which is when it reads the file.');
	io.print(
		'In Docker, many images rewrite server.properties from their environment variables at each start: if this change is gone after a restart, set RCON through the image instead (docs/MINECRAFT_BRIDGE.md, "A server in Docker"). Publish the RCON port on 127.0.0.1 only, never on the internet.',
	);
	return true;
}

async function writeLogPath(configPath: string, logPath: string, io: InitIo): Promise<number> {
	io.print('');
	let text: string;
	try {
		text = await readFile(configPath, 'utf8');
	} catch (error) {
		io.print(`Config: can't read ${configPath}: ${(error as Error).message}`);
		io.print(
			`Save the mcbridge.json the dashboard gave you there, or put this in it: "logPath": ${JSON.stringify(logPath)}`,
		);
		return 1;
	}
	const configDir = resolve(configPath, '..');
	let result = setLogPath(text, configDir, logPath);
	if (result.kind === 'differs') {
		const yes = await io.confirm(
			`${configPath} has "logPath": ${JSON.stringify(result.current)}. Replace it with ${logPath}?`,
		);
		if (!yes) {
			io.print('Config left as it is.');
			return 0;
		}
		result = setLogPath(text, configDir, logPath, true);
	}
	switch (result.kind) {
		case 'invalid':
			io.print(`Config: ${configPath} ${result.why}. Fix it, or download it again, then run this again.`);
			return 1;
		case 'unchanged':
			io.print(`Config: ${configPath} already has this logPath.`);
			break;
		case 'written':
			try {
				// In place, so a `chmod 600` on it holds.
				await writeFile(configPath, result.text);
			} catch (error) {
				io.print(`Config: couldn't write ${configPath}: ${(error as Error).message}`);
				return 1;
			}
			io.print(`Config: logPath written to ${configPath}.`);
			break;
		case 'differs':
			break;
	}
	let config;
	try {
		config = await loadConfig(configPath);
	} catch (error) {
		if (!(error instanceof ConfigError)) throw error;
		io.print(`It still has problems mcbridge would refuse to start with:`);
		for (const problem of error.problems) io.print(`  - ${problem}`);
		return 1;
	}
	io.print(
		config.bot
			? 'It is ready: start mcbridge with it (docs/MINECRAFT_BRIDGE.md, Two-way chat, "3. Start it and announce it").'
			: 'It is ready: start mcbridge with it (docs/MINECRAFT_BRIDGE.md, "5. Try it once by hand").',
	);
	return 0;
}

/** `npm run mcbridge -- init [--server <folder>] [--config <mcbridge.json>]`, from main.ts. */
export async function initMain(args: string[]): Promise<number> {
	let values: { server?: string; config?: string };
	try {
		({ values } = parseArgs({ args, options: { server: { type: 'string' }, config: { type: 'string' } } }));
	} catch (error) {
		console.error(`[mcbridge] ${(error as Error).message}`);
		console.error('[mcbridge] usage: npm run mcbridge -- init [--server <folder>] [--config <mcbridge.json>]');
		return 1;
	}
	// As for --config when running: relative to where the command was typed,
	// not the repository folder `npm run` moves to.
	const cwd = process.env['INIT_CWD'] ?? process.cwd();
	return runInit(
		{
			serverDir: resolve(cwd, values.server ?? '.'),
			...(values.config ? { configPath: resolve(cwd, values.config) } : {}),
		},
		{
			print: (line) => console.log(line),
			confirm: (question) =>
				askYesNo(question, process.stdin, process.stdout, () => {
					// Ctrl+C at a question stops init, rather than reading as no and going on to the config.
					console.log('');
					process.exit(130);
				}),
		},
	);
}

/**
 * One readline per question, opened only to ask. With no terminal (input
 * piped, or run from a script) the input can end before or during a
 * question, which then reads as no rather than throwing; and the first
 * question takes all the piped input, so any later one reads as no too.
 */
export async function askYesNo(
	question: string,
	input: NodeJS.ReadableStream & { readableEnded?: boolean },
	output: NodeJS.WritableStream,
	onInterrupt: () => void,
): Promise<boolean> {
	if (input.readableEnded) return false;
	const rl = createInterface({ input, output });
	try {
		const answer = await new Promise<string | null>((resolveAnswer) => {
			rl.once('SIGINT', onInterrupt);
			rl.once('close', () => resolveAnswer(null));
			rl.question(`${question} [y/N] `).then(resolveAnswer, () => resolveAnswer(null));
		});
		if (answer === null) output.write('\n');
		return answer !== null && /^y(es)?$/i.test(answer.trim());
	} finally {
		rl.close();
	}
}
