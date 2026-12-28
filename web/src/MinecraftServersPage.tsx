import { useId } from 'react';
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
import { requestProblemText } from './problemText.ts';
import { LoadFailure, PageSection } from './ui.tsx';
import { useBotLoad } from './useBotLoad.ts';

type Loaded =
	{ state: 'loading' } | { state: 'problem'; problem: RequestProblem } | ({ state: 'ready' } & MinecraftServers);

function problemText(problem: RequestProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. This page is for a server's admins, in a server the bot is in. If that's you, Discord may not have answered: try again in a minute.";
		case 'too-many-requests':
		case 'unreachable':
		case 'failed':
			return requestProblemText(problem);
	}
}

function BridgeSection({ guildId, bridge }: { guildId: string; bridge: Bridge }) {
	const headingId = useId();
	const base = `/app/servers/${guildId}/minecraft/bridges/${bridge.id}`;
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
				<a href={base}>Change its settings, players' pictures and linked players</a> ·{' '}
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
	const { loaded, retry } = useBotLoad(
		(): Promise<Loaded> =>
			loadMinecraftServers(guildId, fetchFn).then((answer) =>
				answer.ok ? { state: 'ready', ...answer.value } : { state: 'problem', problem: answer.problem },
			),
		[guildId, fetchFn],
	);

	if (loaded.state === 'loading') return <p>Loading the Minecraft servers…</p>;

	if (loaded.state === 'problem') {
		return <LoadFailure problem={loaded.problem} text={problemText(loaded.problem)} retry={retry} />;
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
