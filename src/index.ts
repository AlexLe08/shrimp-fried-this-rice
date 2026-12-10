import { Client, Collection, Events, type GuildMember } from 'discord.js';
import 'dotenv/config';

import { clientOptions } from './core/clientOptions.ts';
import { describeUnrecoverableClose } from './core/gatewayClose.ts';
import { shutdown } from './core/shutdown.ts';
import { toEventListener } from './core/eventListener.ts';
import { findAreaModules, loadCommands } from './core/loadCommands.ts';
import type { Event } from './core/types/event.ts';
import { dashboardPortFromEnv, startDashboard } from './dashboard/server.ts';
import { authConfigFromEnv } from './dashboard/auth.ts';
import { createAnnouncer, postWithWebhook } from './minecraft/announcement.ts';
import { bridgePairing } from './minecraft/dashboardPairing.ts';
import { readBotVersion } from './core/version.ts';
import { commandOverridesReader } from './settings/commandAccess.ts';

const client = new Client(clientOptions);

client.commands = new Collection();

function handleShutdownSignal(signal: string): void {
	// A stuck cleanup (a Discord call hanging) would otherwise hold up a restart,
	// and so a deploy, until systemd's 90-second stop timeout kills the process.
	const forceExitTimer = setTimeout(() => {
		console.error('Graceful shutdown timed out, forcing exit.');
		process.exit(1);
	}, 5000);
	forceExitTimer.unref();

	void shutdown(client, signal).then(() => {
		clearTimeout(forceExitTimer);
		process.exit(0);
	});
}

for (const command of await loadCommands()) {
	client.commands.set(command.data.name, command);
}

for (const fileUrl of findAreaModules('events')) {
	const event = ((await import(fileUrl)) as { default: Event }).default;
	const listener = toEventListener(event.name, event.execute);
	if (event.once) {
		client.once(event.name, listener);
	} else {
		client.on(event.name, listener);
	}
}

client.cooldowns = new Collection();

const dashboardPort = dashboardPortFromEnv(process.env);
if (dashboardPort !== null)
	void startDashboard(dashboardPort, {
		auth: authConfigFromEnv(process.env),
		client,
		pairing: bridgePairing<GuildMember>(client, { notify: postWithWebhook }),
		announcer: createAnnouncer({ post: postWithWebhook }),
		version: readBotVersion(),
		commandOverrides: commandOverridesReader(client),
	});

// A refused privileged intent doesn't fail login(): discord.js gives up on the
// connection and emits shardDisconnect, leaving a process that never logs in
// and that systemd sees as running. It shuts down instead, exiting 0 so
// Restart=on-failure doesn't log in every 5 s against Discord's daily limit
// on session starts, refused each time; its log names the switch to turn on.
client.on(Events.ShardDisconnect, ({ code }) => {
	console.error(describeUnrecoverableClose(code, clientOptions.intents));
	handleShutdownSignal(`gateway close ${code}`);
});

// A failed login (bad token, Discord down) exits nonzero; systemd restarts it.
client.login(process.env['DISCORD_TOKEN']).catch((error: unknown) => {
	console.error('Login failed:', error);
	process.exit(1);
});

// SIGTERM: systemctl stop/restart (every deploy). SIGINT: Ctrl+C locally.
process.on('SIGTERM', () => handleShutdownSignal('SIGTERM'));
process.on('SIGINT', () => handleShutdownSignal('SIGINT'));
