import { execFileSync } from 'node:child_process';
import path from 'node:path';

const PROJECT_ROOT = path.join(import.meta.dirname, '..', '..');

/**
 * The commit the bot's code is at, read once at startup and reported by the
 * dashboard's /health, so an open /app page can tell that the bot behind it
 * was redeployed (decision 0019). Read at startup, not per request: the
 * deploy moves the VM's files to every merge, also one that leaves the bot
 * running, and the running code is what the startup read. Null without git
 * or outside a checkout, logged: the dashboard serves on without it.
 */
export function readBotVersion(cwd: string = PROJECT_ROOT): string | null {
	try {
		return execFileSync('git', ['rev-parse', 'HEAD'], {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
			timeout: 5000,
		}).trim();
	} catch (error) {
		console.warn('Could not read the commit the bot runs; /health reports none:', error);
		return null;
	}
}
