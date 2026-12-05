import { useEffect, useState } from 'react';
import { checkBot } from './health.ts';

export type BotStatus = 'checking' | 'up' | 'down' | 'updated';

export const CHECK_EVERY_MS = 30_000;

/**
 * Whether the bot behind this page is up, checked on load and every 30 s.
 * `updated` once it reports a version other than the first one this page
 * saw: the bot was redeployed while the page was open, so the page may be
 * older than the API it talks to. Compared with the first version seen, not
 * the commit the site was built from, as a merge may publish the site
 * without restarting the bot, or the reverse (decision 0022).
 */
export function useBotStatus(fetchFn: typeof fetch = fetch): BotStatus {
	const [status, setStatus] = useState<BotStatus>('checking');

	useEffect(() => {
		let firstVersion: string | null | undefined;
		let stopped = false;
		const check = async () => {
			const health = await checkBot(fetchFn);
			if (stopped) return;
			if (!health.reachable) {
				setStatus((current) => (current === 'updated' ? current : 'down'));
				return;
			}
			if (firstVersion === undefined) firstVersion = health.version;
			const changed = health.version !== null && firstVersion !== null && health.version !== firstVersion;
			setStatus((current) => (current === 'updated' || changed ? 'updated' : 'up'));
		};
		void check();
		const timer = setInterval(() => void check(), CHECK_EVERY_MS);
		return () => {
			stopped = true;
			clearInterval(timer);
		};
	}, [fetchFn]);

	return status;
}
