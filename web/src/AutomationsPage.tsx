import { useEffect, useRef, useState } from 'react';
import {
	automationsProblemText,
	automationsUrl,
	deleteAutomation,
	describeCondition,
	describeStep,
	describeTrigger,
	setEnabled,
	type AutomationSummary,
	type AutomationsPage as PageData,
	type AutomationsProblem,
	type Names,
} from './automations.ts';
import { openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';

const LIVE_TEXT: Record<LiveStatus, string> = {
	connecting: 'Connecting…',
	live: 'Live: changes show here as they happen, whoever makes them.',
	restarting: 'The bot is restarting. This page reconnects by itself.',
	reconnecting: 'The live connection dropped. Reconnecting…',
	polling: 'Not live: the page reloads the data every 30 seconds while it tries to reconnect.',
	'signed-out': "You're signed out, so this page has stopped updating. Sign in on the dashboard, then open it again.",
	'not-found': "You're no longer an admin of this server, or the bot isn't in it. The page has stopped updating.",
};

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** What one automation's controls are doing, and what came of the last. */
type Busy = { id: number; doing: 'switching' | 'deleting' } | null;
type Problem = { id: number; problem: AutomationsProblem } | null;

function Automation({
	automation,
	names,
	busy,
	problem,
	confirming,
	onSwitch,
	onAskDelete,
	onDelete,
	onCancelDelete,
	final,
}: {
	automation: AutomationSummary;
	names: Names;
	busy: boolean;
	problem: AutomationsProblem | null;
	confirming: boolean;
	onSwitch: () => void;
	onAskDelete: () => void;
	onDelete: () => void;
	onCancelDelete: () => void;
	final: boolean;
}) {
	const { name, spec, enabled, pausedReason, runsUnderWay } = automation;
	const askRef = useRef<HTMLButtonElement>(null);
	const confirmRef = useRef<HTMLButtonElement>(null);
	const wasConfirming = useRef(false);

	// The question replaces its button, so focus moves to it, and back on Cancel.
	useEffect(() => {
		if (confirming) confirmRef.current?.focus();
		else if (wasConfirming.current) askRef.current?.focus();
		wasConfirming.current = confirming;
	}, [confirming]);

	const state = pausedReason !== null ? 'paused' : enabled ? 'on' : 'off';
	return (
		<li className={`automation automation-${state}`}>
			<h2>{name}</h2>
			<p className="automation-state">
				{state === 'on' && 'On.'}
				{state === 'off' && 'Off: it does nothing until switched on.'}
				{state === 'paused' && (
					<>
						Paused: {pausedReason}. Fix that in Discord, then resume it.
						{!enabled && ' It was also switched off.'}
					</>
				)}
			</p>
			<p>
				{describeTrigger(spec.trigger, names)}
				{spec.conditions.length > 0 &&
					`, if ${spec.conditions.map((condition) => describeCondition(condition, names)).join(' and ')}`}
				:
			</p>
			<ol>
				{spec.steps.map((step, index) => (
					<li key={index}>{describeStep(step, names)}</li>
				))}
			</ol>
			{runsUnderWay > 0 && <p>{plural(runsUnderWay, 'member')} part way through it now.</p>}
			{!automation.editable && (
				<p>It posts in a channel you can't see, so only an admin who can see it may change it.</p>
			)}
			{problem && (
				<section aria-live="polite" className="notice notice-problem">
					<p>{automationsProblemText(problem)}</p>
				</section>
			)}
			{confirming ? (
				<section aria-live="polite" className="notice">
					<p>
						Delete {name}?
						{runsUnderWay > 0 && ` The ${plural(runsUnderWay, 'member')} part way through it stop where they are.`}
					</p>
					<button type="button" ref={confirmRef} onClick={onDelete} disabled={busy || final}>
						Delete
					</button>{' '}
					<button type="button" onClick={onCancelDelete} disabled={busy}>
						Cancel
					</button>
				</section>
			) : (
				<p>
					<button type="button" onClick={onSwitch} disabled={busy || final}>
						{state === 'on' ? 'Switch off' : state === 'paused' ? 'Resume' : 'Switch on'}
					</button>{' '}
					<button type="button" ref={askRef} onClick={onAskDelete} disabled={busy || final}>
						Delete
					</button>
				</p>
			)}
		</li>
	);
}

export interface AutomationsPageProps {
	guildId: string;
	fetchFn?: typeof fetch;
	EventSourceImpl?: typeof EventSource;
}

/**
 * A server's automations at /app/servers/<id>/automations, its admins' to see
 * and switch (decision 0028), kept live over the bot's stream (decision 0020).
 */
export function AutomationsPage({ guildId, fetchFn, EventSourceImpl }: AutomationsPageProps) {
	const [data, setData] = useState<PageData | null>(null);
	const [status, setStatus] = useState<LiveStatus>('connecting');
	const [busy, setBusy] = useState<Busy>(null);
	const [problem, setProblem] = useState<Problem>(null);
	const [confirming, setConfirming] = useState<number | null>(null);

	useEffect(() => {
		const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
		return openLiveData<PageData>(automationsUrl(guildId), { onData: setData, onStatus: setStatus }, deps);
	}, [guildId, fetchFn, EventSourceImpl]);

	const final = status === 'signed-out' || status === 'not-found';
	if (!data) {
		return (
			<>
				<p aria-live="polite">{final ? LIVE_TEXT[status] : 'Loading the automations…'}</p>
				{final && (
					<p>
						<a href="/servers">Go to your servers</a>
					</p>
				)}
			</>
		);
	}

	// Each answer is the whole page; the stream brings the same change to every other open page.
	const act = async (id: number, doing: 'switching' | 'deleting', request: () => ReturnType<typeof setEnabled>) => {
		setBusy({ id, doing });
		setProblem(null);
		const answer = await request();
		setBusy(null);
		if (!answer.ok) return setProblem({ id, problem: answer.problem });
		setData(answer.page);
		if (doing === 'deleting') setConfirming(null);
	};

	const names: Names = data;
	return (
		<>
			<p aria-live="polite" className={`status status-${status === 'live' ? 'up' : 'down'}`}>
				{LIVE_TEXT[status]}
			</p>
			{data.automations.length === 0 ? (
				<p>This server has no automations yet.</p>
			) : (
				<ul className="automations">
					{data.automations.map((automation) => (
						<Automation
							key={automation.id}
							automation={automation}
							names={names}
							busy={busy?.id === automation.id}
							problem={problem?.id === automation.id ? problem.problem : null}
							confirming={confirming === automation.id}
							final={final}
							onSwitch={() =>
								void act(automation.id, 'switching', () =>
									// A paused one is switched on to resume it, which clears the pause.
									setEnabled(
										guildId,
										automation.id,
										!(automation.enabled && automation.pausedReason === null),
										fetchFn,
									),
								)
							}
							onAskDelete={() => {
								setProblem(null);
								setConfirming(automation.id);
							}}
							onCancelDelete={() => setConfirming(null)}
							onDelete={() =>
								void act(automation.id, 'deleting', () => deleteAutomation(guildId, automation.id, fetchFn))
							}
						/>
					))}
				</ul>
			)}
		</>
	);
}
