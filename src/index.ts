import { Client, Collection, type GuildMember } from 'discord.js';
import 'dotenv/config';

import { clientOptions } from './core/clientOptions.ts';
import { handleGatewayFailures } from './core/gatewayClose.ts';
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
import { seedAutomationsOf } from './automations/discordMembers.ts';
import { refreshGuildStatusMessage } from './reminders/statusEmbed.ts';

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
		seedAutomations: (guildId) => seedAutomationsOf(client, guildId),
		refreshReminderStatus: (guildId) => refreshGuildStatusMessage(client, guildId),
	});

// A failed login (bad token, Discord down) exits nonzero for systemd to
// restart it; a connection Discord refuses for good (a privileged intent not
// switched on, decision 0027) logs the switch and stops with exit 0 instead
// (core/gatewayClose.ts).
const gateway = handleGatewayFailures(client, {
	intents: clientOptions.intents,
	stop: handleShutdownSignal,
	exit: (status) => process.exit(status),
});
client.login(process.env['DISCORD_TOKEN']).catch(gateway.onLoginFailure);

// SIGTERM: systemctl stop/restart (every deploy). SIGINT: Ctrl+C locally.
process.on('SIGTERM', () => handleShutdownSignal('SIGTERM'));
process.on('SIGINT', () => handleShutdownSignal('SIGINT'));
