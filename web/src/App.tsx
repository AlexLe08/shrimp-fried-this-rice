import { CollectionSettingsPage } from './CollectionSettingsPage.tsx';
import { routeOf, type Route } from './routes.ts';
import { useBotStatus, type BotStatus } from './useBotStatus.ts';

const STATUS_TEXT: Record<Exclude<BotStatus, 'updated'>, string> = {
	checking: 'Checking whether the bot is reachable…',
	up: 'The bot is reachable.',
	down: "The bot isn't reachable right now. It may be restarting; this page checks again every 30 seconds.",
};

function Page({ route, fetchFn }: { route: Route; fetchFn: typeof fetch | undefined }) {
	switch (route.page) {
		case 'home':
			return (
				<>
					<h1>Shrimp Fried Rice dashboard</h1>
					<p>The dashboard's new pages will be here. Until then, its pages are at the main address.</p>
					<p>
						<a href="/">Go to the dashboard</a>
					</p>
				</>
			);
		case 'collection-settings':
			return (
				<>
					<h1>Who sees usernames on the collections page</h1>
					<CollectionSettingsPage guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'not-found':
			return (
				<>
					<h1>Page not found</h1>
					<p>
						<a href="/">Go to the dashboard</a>
					</p>
				</>
			);
	}
}

export function App({ fetchFn, path = window.location.pathname }: { fetchFn?: typeof fetch; path?: string }) {
	const status = useBotStatus(fetchFn);

	return (
		<main>
			<Page route={routeOf(path)} fetchFn={fetchFn} />
			<section aria-live="polite" className={`status status-${status}`}>
				{status === 'updated' ? (
					<p>
						The dashboard was updated.{' '}
						<button type="button" onClick={() => window.location.reload()}>
							Reload
						</button>
					</p>
				) : (
					<p>{STATUS_TEXT[status]}</p>
				)}
			</section>
		</main>
	);
}
