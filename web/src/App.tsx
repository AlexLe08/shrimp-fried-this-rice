import { useEffect, useRef } from 'react';
import { BridgeSettingsPage } from './BridgeSettingsPage.tsx';
import { CatalogPage } from './CatalogPage.tsx';
import { CollectionPage } from './CollectionPage.tsx';
import { CollectionsListPage } from './CollectionsListPage.tsx';
import { AutomationsPage } from './AutomationsPage.tsx';
import { FollowUpsSection } from './FollowUpsSection.tsx';
import { LodestoneSection } from './LodestoneSection.tsx';
import { TrialMembersSection } from './TrialMembersSection.tsx';
import { MinecraftAccountsPage } from './MinecraftAccountsPage.tsx';
import { MinecraftServersPage } from './MinecraftServersPage.tsx';
import { PairingPage } from './PairingPage.tsx';
import { RegeneratePage } from './RegeneratePage.tsx';
import { RemoveBridgePage } from './RemoveBridgePage.tsx';
import { RemindersPage } from './RemindersPage.tsx';
import { ServerSettingsPage } from './ServerSettingsPage.tsx';
import { HomePage } from './HomePage.tsx';
import { setFullLoads, useInAppLinks, useLocationPath } from './navigation.ts';
import { HOME_PATH, routeOf, type Route } from './routes.ts';
import { ServerNav } from './ServerNav.tsx';
import { Button, ConnectionStatus, PageErrorBoundary, PageHeader } from './ui.tsx';
import type { ServerPages } from './serverNav.ts';
import { useBotStatus, type BotStatus } from './useBotStatus.ts';

const STATUS_TEXT: Record<Exclude<BotStatus, 'updated'>, string> = {
	checking: 'Checking whether the bot is reachable…',
	up: 'The bot is reachable.',
	down: "The bot isn't reachable right now. It may be restarting; this page checks again every 30 seconds.",
};

function Page({ route, fetchFn }: { route: Route; fetchFn: typeof fetch | undefined }) {
	switch (route.page) {
		case 'home':
			return <HomePage {...(fetchFn && { fetchFn })} />;
		case 'reminders':
			return (
				<>
					<PageHeader title="Reminders" />
					<RemindersPage guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'minecraft':
			return (
				<>
					<PageHeader title="Minecraft servers" />
					<MinecraftServersPage guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'pairing':
			return (
				<>
					<PageHeader title="Add a Minecraft server" />
					<PairingPage guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'bridge':
			return <BridgeSettingsPage guildId={route.guildId} bridgeId={route.bridgeId} {...(fetchFn && { fetchFn })} />;
		case 'regenerate':
			return <RegeneratePage guildId={route.guildId} bridgeId={route.bridgeId} {...(fetchFn && { fetchFn })} />;
		case 'removeBridge':
			return <RemoveBridgePage guildId={route.guildId} bridgeId={route.bridgeId} {...(fetchFn && { fetchFn })} />;
		case 'minecraftAccounts':
			return (
				<>
					<PageHeader title="My Minecraft accounts" />
					<MinecraftAccountsPage guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'settings':
			return (
				<>
					<PageHeader title="Server settings" />
					<ServerSettingsPage guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'automations':
			return (
				<>
					<PageHeader title="Automations" />
					<AutomationsPage guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'ffxiv':
			return (
				<>
					<PageHeader title="FFXIV">
						<p>The server's Final Fantasy XIV features, each in a section of its own.</p>
					</PageHeader>
					<FollowUpsSection guildId={route.guildId} {...(fetchFn && { fetchFn })} />
					<TrialMembersSection guildId={route.guildId} {...(fetchFn && { fetchFn })} />
					<LodestoneSection guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'collections':
			return (
				<>
					<PageHeader title="Collections" />
					<CollectionsListPage guildId={route.guildId} {...(fetchFn && { fetchFn })} />
				</>
			);
		case 'collection':
			return <CollectionPage guildId={route.guildId} collectionId={route.collectionId} {...(fetchFn && { fetchFn })} />;
		case 'catalog':
			return <CatalogPage guildId={route.guildId} collectionId={route.collectionId} {...(fetchFn && { fetchFn })} />;
		case 'not-found':
			return (
				<>
					<PageHeader title="Page not found" />
					<p>
						<a href={HOME_PATH}>Go to the dashboard</a>
					</p>
				</>
			);
	}
}

// Which of the server's pages a route is, for its navigation; none for a page not about one server.
function serverPageOf(route: Route): { guildId: string; current: keyof ServerPages; within?: boolean } | null {
	switch (route.page) {
		case 'reminders':
			return { guildId: route.guildId, current: 'reminders' };
		case 'minecraft':
			return { guildId: route.guildId, current: 'minecraft' };
		case 'pairing':
		case 'bridge':
		case 'regenerate':
		case 'removeBridge':
			return { guildId: route.guildId, current: 'minecraft', within: true };
		case 'minecraftAccounts':
			return { guildId: route.guildId, current: 'minecraftAccounts' };
		case 'settings':
			return { guildId: route.guildId, current: 'settings' };
		case 'automations':
			return { guildId: route.guildId, current: 'automations' };
		case 'ffxiv':
			return { guildId: route.guildId, current: 'ffxiv' };
		case 'collections':
			return { guildId: route.guildId, current: 'collections' };
		case 'collection':
		case 'catalog':
			return { guildId: route.guildId, current: 'collections', within: true };
		default:
			return null;
	}
}

/** The site's one page: `path` is for tests; otherwise the browser's, followed as links open pages in place. */
export function App({ fetchFn, path: givenPath }: { fetchFn?: typeof fetch; path?: string }) {
	const status = useBotStatus(fetchFn);
	const locationPath = useLocationPath();
	const path = givenPath ?? locationPath;
	const route = routeOf(path);
	const server = serverPageOf(route);
	const mainRef = useRef<HTMLElement>(null);
	const shownPath = useRef(path);
	useInAppLinks();

	// A page older than the bot it talks to: the next link loads the new site rather than keep this one.
	useEffect(() => setFullLoads(status === 'updated'), [status]);

	// After a page swaps in place, nothing tells a screen reader or the keyboard's focus that it did, as a load would.
	useEffect(() => {
		if (shownPath.current === path) return;
		shownPath.current = path;
		const main = mainRef.current;
		const target = main?.querySelector('h1') ?? main;
		if (!target) return;
		if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
		target.focus({ preventScroll: true });
	}, [path]);

	// Keyed by path: each page starts afresh, as on a load, even between two of one kind (one collection, then another),
	// a page that failed included.
	const page = (
		<PageErrorBoundary key={path}>
			<Page route={route} fetchFn={fetchFn} />
		</PageErrorBoundary>
	);

	// The grid needs the width; prose pages keep a readable measure, with room beside them for the navigation.
	const className = [route.page === 'collection' ? 'wide' : '', server ? 'has-nav' : ''].filter(Boolean).join(' ');
	return (
		<main ref={mainRef} className={className || undefined}>
			{server ? (
				<div className="with-nav">
					{/* Kept between the server's pages, with the summary it loaded; keyed so another server's starts empty. */}
					<ServerNav
						key={server.guildId}
						guildId={server.guildId}
						current={server.current}
						within={server.within ?? false}
						{...(fetchFn && { fetchFn })}
					/>
					<div className="page">{page}</div>
				</div>
			) : (
				page
			)}
			<ConnectionStatus as="section" aria-live="polite" state={status}>
				{status === 'updated' ? (
					<p>
						The dashboard was updated.{' '}
						<Button type="button" onClick={() => window.location.reload()}>
							Reload
						</Button>
					</p>
				) : (
					<p>{STATUS_TEXT[status]}</p>
				)}
			</ConnectionStatus>
		</main>
	);
}
