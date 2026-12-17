import { useEffect, useId, useState } from 'react';
import type { RequestProblem } from './api.ts';
import { SERVER_PAGE_LINKS } from './serverNav.ts';
import { loadServerList, type ServerList, type ServerListEntry } from './serverList.ts';
import { Button, LoadProblem, PageHeader, PageSection } from './ui.tsx';

const TITLE = 'Shrimp Fried Rice dashboard';

type Loaded =
	| { state: 'loading' }
	| { state: 'signed-out' }
	| { state: 'problem'; problem: Exclude<RequestProblem, 'signed-out'> }
	| ({ state: 'ready' } & ServerList);

function problemText(problem: Exclude<RequestProblem, 'signed-out'>): string {
	switch (problem) {
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer, so your servers can't be listed. It may be restarting: try again in a moment.";
		case 'not-found':
		case 'failed':
			return 'Something went wrong listing your servers. Please try again.';
	}
}

// The server's name links its first page; an admin's is its reminders, as
// they come first, and anyone else's says which page it is.
function ServerItem({ server }: { server: ServerListEntry }) {
	const [first, ...rest] = SERVER_PAGE_LINKS.filter(({ page }) => server.pages[page]);
	// The bot lists only servers with a page for the viewer; kept so one without lists nothing.
	if (!first) return null;
	return (
		<li>
			<a href={first.href(server.id)}>{server.name}</a>
			{first.page !== 'reminders' && ` (${first.label})`}
			{rest.map(({ page, label, href }) => (
				<span key={page}>
					{' · '}
					<a href={href(server.id)}>{label}</a>
				</span>
			))}
		</li>
	);
}

/**
 * The dashboard's home page at /app (decision 0038), where the bare address
 * goes: Login when signed out, else who is signed in, Log out, and the
 * servers they may open a page of, as the bot's own home and /servers pages
 * showed them. Log out stays a form post to the bot (decision 0038, item 4),
 * so it works even when the list couldn't be loaded.
 */
export function HomePage({ fetchFn }: { fetchFn?: typeof fetch }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);
	const serversId = useId();

	useEffect(() => {
		let stale = false;
		void loadServerList(fetchFn).then((answer) => {
			if (stale) return;
			if (answer.ok) return setLoaded({ state: 'ready', ...answer.value });
			if (answer.problem === 'signed-out') return setLoaded({ state: 'signed-out' });
			setLoaded({ state: 'problem', problem: answer.problem });
		});
		return () => {
			stale = true;
		};
	}, [fetchFn, attempt]);

	if (loaded.state === 'loading') {
		return (
			<>
				<PageHeader title={TITLE} />
				<p>Loading your servers…</p>
			</>
		);
	}

	if (loaded.state === 'signed-out') {
		return (
			<>
				<PageHeader title={TITLE}>
					<p>Log in to see the pages of your servers the bot is in.</p>
				</PageHeader>
				<p>
					<a href="/login">Log in with Discord</a>
				</p>
			</>
		);
	}

	const logOut = (
		<form method="post" action="/logout">
			<Button type="submit">Log out</Button>
		</form>
	);

	if (loaded.state === 'problem') {
		return (
			<>
				<PageHeader title={TITLE}>{logOut}</PageHeader>
				<LoadProblem
					text={problemText(loaded.problem)}
					way={{
						retry: () => {
							setLoaded({ state: 'loading' });
							setAttempt((count) => count + 1);
						},
					}}
				/>
			</>
		);
	}

	return (
		<>
			<PageHeader title={TITLE}>
				<p>Signed in as {loaded.user.name}.</p>
				{logOut}
			</PageHeader>
			<PageSection headingId={serversId} title="Your servers">
				{loaded.servers.length === 0 ? (
					<p>
						No servers to show. This lists the servers the bot is in where you're an admin or a moderator (the server's
						owner, Administrators, members with an admin or moderator role, and Manage Server if the server counts it),
						can link your Minecraft account to a Minecraft server it has, or can open a collection it has.
					</p>
				) : (
					<ul>
						{loaded.servers.map((server) => (
							<ServerItem key={server.id} server={server} />
						))}
					</ul>
				)}
			</PageSection>
		</>
	);
}
