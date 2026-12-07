import { useEffect, useState } from 'react';
import { loadServerSummary, type ServerPages, type ServerSummary } from './serverNav.ts';

// In the order /servers lists them. The reminders and Minecraft pages are the
// bot's own (Hono), not /app's, so they're plain links to the dashboard.
const LINKS: { page: keyof ServerPages; label: string; href: (guildId: string) => string }[] = [
	{ page: 'settings', label: 'Settings', href: (id) => `/app/servers/${id}/settings` },
	{ page: 'reminders', label: 'Reminders', href: (id) => `/servers/${id}` },
	{ page: 'minecraft', label: 'Minecraft servers', href: (id) => `/servers/${id}/minecraft` },
	{ page: 'minecraftAccounts', label: 'My Minecraft accounts', href: (id) => `/servers/${id}/minecraft/accounts` },
	{ page: 'collections', label: 'Collections', href: (id) => `/app/servers/${id}/collections` },
	{ page: 'collectionSettings', label: 'Who sees usernames', href: (id) => `/app/servers/${id}/collection-settings` },
];

/**
 * A server's pages beside the one open, as other bots' dashboards have: only
 * those the viewer may open, so none answers them 404. Nothing until the bot
 * has answered, and nothing if it doesn't: the page beside it says why.
 */
export function ServerNav({
	guildId,
	current,
	fetchFn,
}: {
	guildId: string;
	current: keyof ServerPages;
	fetchFn?: typeof fetch;
}) {
	const [summary, setSummary] = useState<ServerSummary | null>(null);

	useEffect(() => {
		let stale = false;
		void loadServerSummary(guildId, fetchFn).then((answer) => {
			if (!stale) setSummary(answer);
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn]);

	if (!summary) return null;
	// The page open is always listed, even if the answer predates the right to it.
	const shown = LINKS.filter(({ page }) => summary.pages[page] || page === current);
	return (
		<nav aria-label={summary.name} className="server-nav">
			<p className="server-name">{summary.name}</p>
			<ul>
				{shown.map(({ page, label, href }) => (
					<li key={page}>
						{page === current ? <strong aria-current="page">{label}</strong> : <a href={href(guildId)}>{label}</a>}
					</li>
				))}
			</ul>
			<p>
				<a href="/servers">All your servers</a>
			</p>
		</nav>
	);
}
