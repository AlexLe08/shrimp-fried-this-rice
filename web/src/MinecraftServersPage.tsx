import { useEffect, useId, useState } from 'react';
import type { RequestProblem } from './api.ts';
import {
	channelText,
	loadMinecraftServers,
	managersText,
	stateText,
	type Bridge,
	type MinecraftServers,
} from './minecraftServers.ts';
import { plural } from './reminders.ts';
import { HOME_PATH } from './routes.ts';
import { LoadProblem, PageSection } from './ui.tsx';

type Loaded =
	{ state: 'loading' } | { state: 'problem'; problem: RequestProblem } | ({ state: 'ready' } & MinecraftServers);

function problemText(problem: RequestProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. This page is for a server's admins, in a server the bot is in. If that's you, Discord may not have answered: try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

// Its players' pictures and links, regenerating and removing are still the
// bot's own (Hono) pages until each moves (docs/plans/dashboard-pages-to-app.md,
// P8 and P9), so plain links there.
const botBridgePath = (guildId: string, bridgeId: string) => `/servers/${guildId}/minecraft/bridges/${bridgeId}`;

function BridgeSection({ guildId, bridge }: { guildId: string; bridge: Bridge }) {
	const headingId = useId();
	const base = botBridgePath(guildId, bridge.id);
	return (
		<PageSection headingId={headingId} title={bridge.serverName}>
			<p>{stateText(bridge.state)}</p>
			<p>
				Chat in {channelText(bridge.chat)}, alerts in {channelText(bridge.alerts)}.
			</p>
			<p>
				{bridge.announced
					? 'Messages posted in its chat channel go into the game.'
					: "Messages posted in its chat channel don't go into the game yet: the bot announces it there when the server's helper first connects."}
			</p>
			<p>
				<a href={`/app/servers/${guildId}/minecraft/bridges/${bridge.id}`}>Change its settings</a> ·{' '}
				<a href={base}>Players' pictures and linked players</a> ·{' '}
				<a href={`${base}/regenerate`}>Regenerate its config</a> · <a href={`${base}/remove`}>Remove it</a>
			</p>
		</PageSection>
	);
}

/**
 * A server's Minecraft servers (decision 0038, P5), for its admins: each
 * bridge's channels, whether its chat goes into the game, and the server's
 * state as of the page load (live updates come after the plan). What it shows
 * and how is the bot's own page's, moved as it was.
 */
export function MinecraftServersPage({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let stale = false;
		void loadMinecraftServers(guildId, fetchFn).then((answer) => {
			if (stale) return;
			setLoaded(answer.ok ? { state: 'ready', ...answer.value } : { state: 'problem', problem: answer.problem });
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, attempt]);

	if (loaded.state === 'loading') return <p>Loading the Minecraft servers…</p>;

	if (loaded.state === 'problem') {
		const final = loaded.problem === 'signed-out' || loaded.problem === 'not-found';
		return (
			<LoadProblem
				text={problemText(loaded.problem)}
				way={
					final
						? { href: HOME_PATH, label: 'Go to the dashboard' }
						: {
								retry: () => {
									setLoaded({ state: 'loading' });
									setAttempt((count) => count + 1);
								},
							}
				}
			/>
		);
	}

	return (
		<>
			<p>
				{plural(loaded.bridges.length, 'Minecraft server')} of {loaded.max} paired with this Discord server.
			</p>
			<p>
				{managersText(loaded.adminRoles)} <a href={`/app/servers/${guildId}/settings`}>Server settings</a>
			</p>
			{loaded.bridges.length === 0 ? (
				<p>No Minecraft servers paired yet.</p>
			) : (
				loaded.bridges.map((bridge) => <BridgeSection key={bridge.id} guildId={guildId} bridge={bridge} />)
			)}
			{loaded.bridges.length < loaded.max && (
				<p>
					<a href={`/app/servers/${guildId}/minecraft/new`}>Add a Minecraft server</a>
				</p>
			)}
		</>
	);
}
