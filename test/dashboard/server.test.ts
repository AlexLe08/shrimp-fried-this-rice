import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	KEEP_ALIVE_TIMEOUT_MS,
	__dashboardServerForTests,
	dashboardPortFromEnv,
	runningLinking,
	startDashboard,
	stopDashboard,
} from '../../src/dashboard/server.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { type Envelope, deriveKeys, newBridgeSecret, open, seal } from '../../src/minecraft/bridge/seal.ts';
import { HelperHub } from '../../src/minecraft/helperHub.ts';
import { testBridge } from '../minecraft/testBridge.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { createCollection } from '../../src/collections/storage.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';

afterEach(async () => {
	await stopDashboard();
	vi.restoreAllMocks();
});

function quietLogs(): { error: ReturnType<typeof vi.spyOn> } {
	vi.spyOn(console, 'log').mockImplementation(() => {});
	return { error: vi.spyOn(console, 'error').mockImplementation(() => {}) };
}

/** A paired bridge, and a helper's sealed POST to the running dashboard. */
function helperFor(port: number) {
	__resetForTests();
	const keys = deriveKeys(newBridgeSecret());
	const { id } = testBridge({ keys, now: Date.now() });
	async function call(route: string, message: unknown, signal?: AbortSignal) {
		const request = seal(keys, 'request', { bridgeId: id, route }, message, Date.now());
		const response = await fetch(`http://127.0.0.1:${port}/minecraft/${route}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(request),
			signal: signal ?? null,
		});
		const opened = open(
			keys,
			'response',
			{ bridgeId: id, route, replyTo: request.iv },
			(await response.json()) as Envelope,
		);
		return { status: response.status, message: opened.ok ? opened.message : opened.reason };
	}
	return { id, call };
}

/** GET over a keep-alive agent, which leaves the connection open and idle afterwards. */
function getKeepAlive(port: number, agent: http.Agent): Promise<string> {
	return new Promise((resolve, reject) => {
		http
			.get({ host: '127.0.0.1', port, path: '/health', agent }, (response) => {
				let body = '';
				response.on('data', (chunk: Buffer) => (body += chunk.toString()));
				response.on('end', () => resolve(body));
			})
			.on('error', reject);
	});
}

describe('dashboardPortFromEnv', () => {
	it('is null when DASHBOARD_PORT is unset or empty, without logging', () => {
		const { error } = quietLogs();

		expect(dashboardPortFromEnv({})).toBeNull();
		expect(dashboardPortFromEnv({ DASHBOARD_PORT: '' })).toBeNull();
		expect(error).not.toHaveBeenCalled();
	});

	it('reads a port number', () => {
		expect(dashboardPortFromEnv({ DASHBOARD_PORT: '8787' })).toBe(8787);
		expect(dashboardPortFromEnv({ DASHBOARD_PORT: '1' })).toBe(1);
		expect(dashboardPortFromEnv({ DASHBOARD_PORT: '65535' })).toBe(65535);
	});

	it.each(['0', '65536', '-1', '80.5', ' 8787', '8787abc', 'abc', '1e3'])('refuses %j, logging why', (value) => {
		const { error } = quietLogs();

		expect(dashboardPortFromEnv({ DASHBOARD_PORT: value })).toBeNull();
		expect(error).toHaveBeenCalledWith(expect.stringContaining('DASHBOARD_PORT'));
	});
});

describe('startDashboard', () => {
	it('serves the app on 127.0.0.1 only', async () => {
		quietLogs();
		const port = await startDashboard(0);

		expect(port).not.toBeNull();
		expect((__dashboardServerForTests()?.address() as AddressInfo).address).toBe('127.0.0.1');
		const response = await fetch(`http://127.0.0.1:${port}/health`);
		expect(await response.text()).toBe('ok');
	});

	it('keeps idle connections open longer than cloudflared does (90 s)', async () => {
		quietLogs();
		await startDashboard(0);

		expect(KEEP_ALIVE_TIMEOUT_MS).toBeGreaterThan(90_000);
		expect(__dashboardServerForTests()?.keepAliveTimeout).toBe(KEEP_ALIVE_TIMEOUT_MS);
	});

	it("leaves the process's global Request and Response alone", async () => {
		quietLogs();
		const { Request, Response } = globalThis;
		await startDashboard(0);

		expect(globalThis.Request).toBe(Request);
		expect(globalThis.Response).toBe(Response);
	});

	it('resolves null and logs, rather than throwing, when the port is taken', async () => {
		const { error } = quietLogs();
		const other = net.createServer();
		await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
		const port = (other.address() as AddressInfo).port;

		const result = await startDashboard(port);

		expect(result).toBeNull();
		expect(error).toHaveBeenCalledWith('The dashboard is off: its server failed:', expect.anything());
		expect(__dashboardServerForTests()).toBeNull();
		await new Promise((resolve) => other.close(resolve));
	});

	it('resolves null and logs, rather than throwing, when the server throws as it starts', async () => {
		const { error } = quietLogs();

		await expect(startDashboard(70_000)).resolves.toBeNull();

		expect(error).toHaveBeenCalledWith('The dashboard is off: its server failed:', expect.any(RangeError));
		expect(__dashboardServerForTests()).toBeNull();
	});

	it('refuses to start a second server while one is running', async () => {
		const { error } = quietLogs();
		await startDashboard(0);
		const running = __dashboardServerForTests();

		await expect(startDashboard(0)).resolves.toBeNull();

		expect(error).toHaveBeenCalledWith(expect.stringContaining('already running'));
		expect(__dashboardServerForTests()).toBe(running);
	});
});

describe("the Minecraft helper's long poll", () => {
	it('is released when the helper hangs up, so a message after it waits for the next poll', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		quietLogs();
		const hub = new HelperHub();
		const port = (await startDashboard(0, { auth: null, helpers: hub }))!;
		const helper = helperFor(port);
		const { message } = await helper.call('connect', {});
		const { session } = message as { session: string };
		const controller = new AbortController();

		const abandoned = helper.call('poll', { session }, controller.signal).catch(() => 'aborted');
		await vi.waitFor(() => expect(hub.__isPollHeldForTests(helper.id)).toBe(true));
		controller.abort();

		await expect(abandoned).resolves.toBe('aborted');
		await vi.waitFor(() => expect(hub.__isPollHeldForTests(helper.id)).toBe(false));
		hub.deliver(helper.id, 'kept');
		await expect(helper.call('poll', { session })).resolves.toEqual({ status: 200, message: { messages: ['kept'] } });
	});
});

describe('runningLinking', () => {
	it("gives /minecraft link the codes the helper's `!link` reports are checked against", async () => {
		quietLogs();
		const port = (await startDashboard(0))!;
		const helper = helperFor(port);
		const code = runningLinking()!.linkCodes.issue(helper.id, 'Steve', 'u1');

		const report = { player: 'Steve', code, uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', onlineMode: true };
		const { message } = await helper.call('link', report);

		expect(message).toEqual(expect.objectContaining({ result: 'linked' }));
	});

	it("shares the dashboard's per-account limit on codes", async () => {
		const linkCodeRequests = { take: vi.fn(() => 0) };
		await startDashboard(0, { auth: null, linkCodeRequests });

		expect(runningLinking()!.linkCodeRequests).toBe(linkCodeRequests);
	});

	it('is null while the dashboard is off, as no helper could report a code then', async () => {
		expect(runningLinking()).toBeNull();
		await startDashboard(0);
		await stopDashboard();

		expect(runningLinking()).toBeNull();
	});
});

describe('stopDashboard', () => {
	it("answers a helper's held poll at once rather than cutting it off after the grace", async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		quietLogs();
		const hub = new HelperHub();
		const port = (await startDashboard(0, { auth: null, helpers: hub }))!;
		const helper = helperFor(port);
		const { message } = await helper.call('connect', {});
		const poll = helper.call('poll', message);
		await vi.waitFor(() => expect(hub.__isPollHeldForTests(helper.id)).toBe(true));

		const started = Date.now();
		await stopDashboard(60_000);

		expect(Date.now() - started).toBeLessThan(2000);
		await expect(poll).resolves.toEqual({ status: 200, message: { messages: [] } });
	});

	it('closes the relay announcer, so a post finishing later records nothing in a closed database', async () => {
		const announcer = { ensure: vi.fn(() => Promise.resolve()), close: vi.fn() };
		await startDashboard(0, { auth: null, announcer });

		await stopDashboard();

		expect(announcer.close).toHaveBeenCalledOnce();
	});

	it("tells an open page's stream the bot is restarting and ends it, rather than waiting out the grace", async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		quietLogs();
		__resetForTests();
		const created = createCollection('g1', 'FF14 Mounts', Date.now());
		if (!created.ok) throw new Error(created.error);
		const { token } = startSession({ id: 'member-1', username: 'Bea' }, Date.now());
		const client = fakeClient([fakeGuild('g1', 'Shrimp Hall', { 'member-1': false })]);
		const port = (await startDashboard(0, { auth: null, client }))!;
		const response = await fetch(`http://127.0.0.1:${port}/api/servers/g1/collections/${created.value.id}/events`, {
			headers: { Cookie: `__Host-session=${token}` },
		});
		expect(response.status).toBe(200);
		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let received = decoder.decode((await reader.read()).value);
		expect(received).toMatch(/^event: page\n/);

		const started = Date.now();
		await stopDashboard(60_000);
		for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
			received += decoder.decode(chunk.value);
		}

		expect(Date.now() - started).toBeLessThan(2000);
		expect(received).toMatch(/event: restarting\ndata: \n\n$/);
	});

	it('does nothing when the dashboard was never started', async () => {
		await expect(stopDashboard()).resolves.toBeUndefined();
	});

	it("stops taking requests, without waiting on an idle keep-alive connection's timeout", async () => {
		quietLogs();
		const port = (await startDashboard(0))!;
		const agent = new http.Agent({ keepAlive: true });
		expect(await getKeepAlive(port, agent)).toBe('ok');

		const started = Date.now();
		await stopDashboard(60_000);

		expect(Date.now() - started).toBeLessThan(2000);
		expect(__dashboardServerForTests()).toBeNull();
		await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
		agent.destroy();
	});

	it('cuts off a request still under way once the grace period is over', async () => {
		quietLogs();
		const port = (await startDashboard(0))!;
		const client = net.connect(port, '127.0.0.1');
		await new Promise((resolve) => client.once('connect', resolve));
		const closed = new Promise((resolve) => client.once('close', resolve));
		// Headers never finished: the server counts it as a request under way.
		client.write('GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n');
		await new Promise((resolve) => setTimeout(resolve, 50));

		const started = Date.now();
		await stopDashboard(100);

		expect(Date.now() - started).toBeLessThan(2000);
		await closed;
	});
});
