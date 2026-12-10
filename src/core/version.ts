import { execFileSync } from 'node:child_process';
import path from 'node:path';

const PROJECT_ROOT = path.join(import.meta.dirname, '..', '..');

/**
 * The bot's version: the last commit that changed something outside web/
 * other than Markdown, read once at startup and reported by the dashboard's /health, so an open
 * /app page can tell that the bot behind it was redeployed (decision 0022).
 * Not HEAD: a merge that changes only web/ moves the VM's files without
 * restarting the bot (decision 0019), nor does one changing only Markdown
 * (the deploy's own rule, in ci.yml), and a crash after either restarts the
 * same code, which shouldn't ask open pages for a reload. Null without git or
 * outside a checkout, logged: the dashboard serves on without it.
 */
export function readBotVersion(cwd: string = PROJECT_ROOT): string | null {
	try {
		const commit = execFileSync(
			'git',
			['log', '-1', '--format=%H', '--', '.', ':(exclude)web', ':(exclude,glob)**/*.md'],
			{
				cwd,
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'ignore'],
				timeout: 5000,
			},
		).trim();
		return commit || null;
	} catch (error) {
		console.warn('Could not read the commit the bot runs; /health reports none:', error);
		return null;
	}
}
