import { useEffect, useRef, useState } from 'react';
import type { RequestProblem } from './api.ts';
import { problemText, removeBridge, type ConfigStop, type Removed } from './bridgeConfig.ts';
import { loadBridgeSettings } from './bridgeSettings.ts';
import { Button, FormOutcome, LoadFailure, Notice, PageHeader } from './ui.tsx';
import { useBotLoad } from './useBotLoad.ts';
import { UndeletedWebhooks } from './UndeletedWebhooks.tsx';

type Shown =
	| { state: 'loading' }
	| { state: 'stopped'; problem: RequestProblem }
	| { state: 'confirm'; serverName: string }
	| { state: 'removed'; removed: Removed };

// Sending again is safe: removing twice finds nothing the second time.
type SendProblem = Exclude<RequestProblem, 'signed-out' | 'not-found'> | ConfigStop;

const sendProblemText = (problem: SendProblem) =>
	problem === 'unreachable'
		? "The bot didn't answer, so it may have removed it. Look on its Minecraft servers before trying again."
		: problemText(problem);

function RemovedNotice({ removed }: { removed: Removed }) {
	const said = useRef<HTMLElement>(null);
	useEffect(() => said.current?.focus(), []);
	return (
		<>
			<Notice kind="saved" ref={said} tabIndex={-1}>
				{removed.serverName} is removed.
			</Notice>
			<UndeletedWebhooks webhooks={removed.undeleted} />
		</>
	);
}

/**
 * Removing a Minecraft server from its Discord server (decision 0038, P9),
 * for the admins: what goes with it, then Remove, then any webhook Discord
 * kept. The page is the confirmation, as the bot's own was.
 */
export function RemoveBridgePage({
	guildId,
	bridgeId,
	fetchFn,
}: {
	guildId: string;
	bridgeId: string;
	fetchFn?: typeof fetch;
}) {
	const {
		loaded: shown,
		retry,
		replace: setShown,
	} = useBotLoad(
		// Its settings give its name; nothing more is needed to ask.
		(): Promise<Shown> =>
			loadBridgeSettings(guildId, bridgeId, fetchFn).then((answer) =>
				answer.ok
					? { state: 'confirm', serverName: answer.value.settings.serverName }
					: { state: 'stopped', problem: answer.problem },
			),
		[guildId, bridgeId, fetchFn],
	);
	const [sending, setSending] = useState(false);
	const [sendProblem, setSendProblem] = useState<SendProblem | null>(null);
	const minecraftPath = `/app/servers/${guildId}/minecraft`;

	const onRemove = async () => {
		setSending(true);
		setSendProblem(null);
		const answer = await removeBridge(guildId, bridgeId, fetchFn);
		setSending(false);
		if (answer.ok) setShown({ state: 'removed', removed: answer.value });
		else if (answer.problem === 'signed-out' || answer.problem === 'not-found') {
			setShown({ state: 'stopped', problem: answer.problem });
		} else setSendProblem(answer.problem);
	};

	const back = (
		<p>
			<a href={minecraftPath}>Back to its Minecraft servers</a>
		</p>
	);

	if (shown.state === 'loading' || shown.state === 'stopped') {
		return (
			<>
				<PageHeader title="Remove a Minecraft server" />
				{shown.state === 'loading' ? (
					<p>Loading…</p>
				) : (
					<LoadFailure
						problem={shown.problem}
						text={problemText(shown.problem)}
						retry={retry}
						notFound={{ href: minecraftPath, label: 'Go to its Minecraft servers' }}
					/>
				)}
			</>
		);
	}

	if (shown.state === 'removed') {
		return (
			<>
				<PageHeader title={`${shown.removed.serverName} removed`} />
				<RemovedNotice removed={shown.removed} />
				{back}
			</>
		);
	}

	return (
		<>
			<PageHeader title={`Remove ${shown.serverName}`} />
			<p>
				Removing it deletes its two webhooks, every member's link to a player on it, and the pictures set for its
				players. Its helper stops posting in Discord and reaching the bot, and messages in its chat channel stop going
				into the game. This can't be undone: pairing it again makes a new config.
			</p>
			<Button type="button" kind="danger" disabled={sending} onClick={() => void onRemove()}>
				{sending ? 'Removing…' : 'Remove'}
			</Button>
			<FormOutcome outcome={sendProblem && { kind: 'problem', text: sendProblemText(sendProblem) }} />
			{back}
		</>
	);
}
