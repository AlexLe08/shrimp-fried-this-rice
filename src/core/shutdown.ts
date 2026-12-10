import type { Client } from 'discord.js';
import { stopScheduler } from './scheduler.ts';
import { closeDatabase } from './database.ts';
import { stopDashboard } from '../dashboard/server.ts';

let underway: Promise<void> | null = null;

// A second call (Ctrl+C twice, SIGTERM during SIGINT, or a deploy's SIGTERM
// while a refused gateway shuts the bot down) waits for the shutdown under
// way rather than starting another, and resolves only once it's done, so its
// caller can't exit before the database is closed.
export function shutdown(client: Client, signal: string): Promise<void> {
	underway ??= shutDown(client, signal);
	return underway;
}

async function shutDown(client: Client, signal: string): Promise<void> {
	console.log(`\nReceived ${signal}, shutting down gracefully...`);

	// First, so no request reaches a destroyed client or a closed database.
	await stopDashboard();

	// Waits for a send already under way, which still needs the client to
	// finish and the database to record it; otherwise the reminder is sent
	// again after the restart.
	await stopScheduler();

	// Separate try blocks: the database still closes if destroying the client fails.
	try {
		await client.destroy();
	} catch (error) {
		console.error('Error while destroying the Discord client:', error);
	}

	try {
		closeDatabase();
	} catch (error) {
		console.error('Error while closing the database:', error);
	}

	console.log('Shutdown complete.');
}

/** Test-only: resets the shutdown guard between tests. Not used in application code. */
export function __resetShutdownStateForTests(): void {
	underway = null;
}
