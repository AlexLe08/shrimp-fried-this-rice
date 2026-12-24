import { useEffect, useRef, useState } from 'react';
import { Button, ButtonRow, ConnectionStatus, Notice, VisuallyHidden } from './ui.tsx';
import {
	isPage,
	automationsProblemText,
	automationsUrl,
	botRoleWarning,
	deleteAutomation,
	describeCondition,
	describeStep,
	describeTrigger,
	rolesChangedBy,
	setEnabled,
	type AutomationSummary,
	type AutomationsPage as PageData,
	type AutomationsProblem,
	type Names,
} from './automations.ts';
import { isFinal, openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';
import { AutomationEditor } from './AutomationEditor.tsx';
import { draftOf, template, type Draft, type TemplateName } from './automationDraft.ts';
import { HOME_PATH } from './routes.ts';

const TEMPLATES: { name: TemplateName; label: string }[] = [
	{ name: 'check-in', label: 'Role check-in: asks members who took a role a while ago to update it' },
	{ name: 'welcome', label: 'Welcome: greets each member who joins' },
	{ name: 'join-role', label: 'Join role: gives each member who joins a role' },
	{ name: 'blank', label: 'Blank' },
];

const LIVE_TEXT: Record<LiveStatus, string> = {
	connecting: 'Connecting…',
	live: 'Live: changes show here as they happen, whoever makes them.',
	restarting: 'The bot is restarting. This page reconnects by itself.',
	reconnecting: 'The live connection dropped. Reconnecting…',
	polling: 'Not live: the page reloads the data every 30 seconds while it tries to reconnect.',
	'signed-out': "You're signed out, so this page has stopped updating. Sign in on the dashboard, then open it again.",
	'not-found': "You're no longer an admin of this server, or the bot isn't in it. The page has stopped updating.",
	outdated:
		"This page can't show what the bot sent, so it has stopped updating. The dashboard may have been updated: reload the page, in a minute if it shows this again.",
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
	botWarning,
	busy,
	problem,
	confirming,
	onSwitch,
	onAskDelete,
	onDelete,
	onCancelDelete,
	onEdit,
	focusEdit,
	final,
}: {
	automation: AutomationSummary;
	names: Names;
	/** Why the bot can't give or take its roles now, if it can't. */
	botWarning: string | null;
	busy: boolean;
	problem: AutomationsProblem | null;
	confirming: boolean;
	onSwitch: () => void;
	onAskDelete: () => void;
	onDelete: () => void;
	onCancelDelete: () => void;
	/** Undefined when the form can't show it (a post they can't see). */
	onEdit: (() => void) | undefined;
	/** Back from its form: focus returns to its Edit button. */
	focusEdit: boolean;
	final: boolean;
}) {
	const { name, spec, enabled, pausedReason, runsUnderWay } = automation;
	const askRef = useRef<HTMLButtonElement>(null);
	const confirmRef = useRef<HTMLButtonElement>(null);
	const wasConfirming = useRef(false);
	const editRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (focusEdit) editRef.current?.focus();
	}, [focusEdit]);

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
						Paused: {pausedReason}. Once that's fixed, resume it.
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
			{spec.trigger.kind !== 'member_joined' && (
				<p>
					{spec.botChangesTrigger
						? 'Roles this bot gives or takes start it too.'
						: "Roles this bot gives or takes don't start it."}
				</p>
			)}
			{botWarning && (
				<Notice as="section">
					<p>{botWarning}</p>
				</Notice>
			)}
			{runsUnderWay > 0 && <p>{plural(runsUnderWay, 'member')} part way through it now.</p>}
			{!automation.editable && (
				<p>It posts in a channel you can't see, so only an admin who can see it may change it.</p>
			)}
			{problem && (
				<Notice as="section" kind="problem" aria-live="polite">
					<p>{automationsProblemText(problem)}</p>
				</Notice>
			)}
			{confirming ? (
				<Notice as="section" aria-live="polite">
					<p>
						Delete {name}?
						{runsUnderWay > 0 && ` The ${plural(runsUnderWay, 'member')} part way through it stop where they are.`}
					</p>
					<ButtonRow>
						<Button type="button" kind="danger" ref={confirmRef} onClick={onDelete} disabled={busy || final}>
							Delete
						</Button>
						<Button type="button" onClick={onCancelDelete} disabled={busy}>
							Cancel
						</Button>
					</ButtonRow>
				</Notice>
			) : (
				<ButtonRow>
					{onEdit && (
						<Button type="button" ref={editRef} onClick={onEdit} disabled={busy || final}>
							Edit
						</Button>
					)}
					<Button type="button" onClick={onSwitch} disabled={busy || final}>
						{state === 'on' ? 'Switch off' : state === 'paused' ? 'Resume' : 'Switch on'}
					</Button>
					<Button type="button" ref={askRef} onClick={onAskDelete} disabled={busy || final}>
						Delete
					</Button>
				</ButtonRow>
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
	// The last outcome, read out by an ever-present live region: a region
	// mounted with its text often isn't announced.
	const [said, setSaid] = useState('');
	// Pages the stream has brought: an action's answer older than the latest
	// isn't shown over it (another admin's change, or the runner pausing one).
	const streamPages = useRef(0);
	// Where focus goes once a deleted automation, and the button it was on, has gone.
	const statusRef = useRef<HTMLParagraphElement>(null);
	// The form open: a new automation's (id null) or one's, from its draft.
	const [editing, setEditing] = useState<{ id: number | null; draft: Draft } | null>(null);
	const [startFrom, setStartFrom] = useState<TemplateName>('check-in');
	// The automation whose form just closed, whose Edit button takes focus back.
	const [backTo, setBackTo] = useState<number | null>(null);
	const pagesAtSave = useRef(0);
	// The automation being changed was deleted meanwhile (another admin, another
	// tab): its form has nothing left to save, so the page is as if it closed.
	const editedGone =
		data !== null && editing !== null && editing.id !== null && !data.automations.some((a) => a.id === editing.id);
	const open = editedGone ? null : editing;

	// Its form, and the focus in it, went with it: focus moves to the top.
	useEffect(() => {
		if (editedGone) statusRef.current?.focus();
	}, [editedGone]);

	useEffect(() => {
		const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
		return openLiveData<PageData>(
			automationsUrl(guildId),
			{
				isData: isPage,
				onData: (next) => {
					streamPages.current++;
					setData(next);
				},
				onStatus: setStatus,
			},
			deps,
		);
	}, [guildId, fetchFn, EventSourceImpl]);

	const final = isFinal(status);
	if (!data) {
		return (
			<>
				<p aria-live="polite">{final ? LIVE_TEXT[status] : 'Loading the automations…'}</p>
				{/* An old page's way home opens in place, in the same old site: only a reload gets the new one. */}
				{status === 'outdated' ? (
					<Button type="button" onClick={() => window.location.reload()}>
						Reload
					</Button>
				) : (
					final && (
						<p>
							<a href={HOME_PATH}>Go to your servers</a>
						</p>
					)
				)}
			</>
		);
	}

	// Each answer is the whole page, shown unless the stream has brought a
	// newer one meanwhile; the stream brings the change to every other open page.
	const act = async (
		automation: AutomationSummary,
		doing: 'switching' | 'deleting',
		request: () => ReturnType<typeof setEnabled>,
	) => {
		const { id, name } = automation;
		setBusy({ id, doing });
		setProblem(null);
		setSaid('');
		const pagesBefore = streamPages.current;
		const answer = await request();
		setBusy(null);
		if (!answer.ok) return setProblem({ id, problem: answer.problem });
		if (streamPages.current === pagesBefore) setData(answer.page);
		if (doing === 'deleting') {
			setConfirming(null);
			setSaid(`Deleted ${name}.`);
			statusRef.current?.focus();
			return;
		}
		const now = answer.page.automations.find((a) => a.id === id);
		setSaid(now?.enabled && now.pausedReason === null ? `Switched on ${name}.` : `Switched off ${name}.`);
	};

	const names: Names = data;
	const atLimit = data.automations.length >= (data.limits['automations'] ?? Infinity);
	const goneNotice = editedGone && editing && (
		<Notice as="section" aria-live="polite">
			<p>{editing.draft.name} was deleted while you were changing it, by another admin or in another tab.</p>
		</Notice>
	);
	const closeEditor = (id: number | null) => {
		setEditing(null);
		setBackTo(id);
		if (id === null) statusRef.current?.focus();
	};
	// A save's answer, shown unless the stream has brought a newer page since it was sent.
	const noteSaving = () => {
		pagesAtSave.current = streamPages.current;
	};
	const saved = (page: PageData, name: string, id: number | null) => {
		if (streamPages.current === pagesAtSave.current) setData(page);
		setSaid(id === null ? `Created ${name}.` : `Saved ${name}.`);
		closeEditor(id);
	};
	const editorFor = (draft: Draft, automation: AutomationSummary | null) => (
		<AutomationEditor
			guildId={guildId}
			page={data}
			start={draft}
			editing={automation && { id: automation.id, spec: automation.spec, runsUnderWay: automation.runsUnderWay }}
			{...(fetchFn && { fetchFn })}
			onSaving={noteSaving}
			onSaved={saved}
			onCancel={closeEditor}
		/>
	);
	return (
		<>
			<ConnectionStatus aria-live="polite" state={status === 'live' ? 'up' : 'down'} ref={statusRef} tabIndex={-1}>
				{LIVE_TEXT[status]}
			</ConnectionStatus>
			<VisuallyHidden as="p" aria-live="polite">
				{said}
			</VisuallyHidden>
			{goneNotice}
			{open?.id === null ? (
				editorFor(open.draft, null)
			) : (
				<form
					className="new-automation"
					onSubmit={(event) => {
						event.preventDefault();
						setSaid('');
						setEditing({ id: null, draft: template(startFrom) });
					}}
				>
					<label>
						Start from{' '}
						<select value={startFrom} onChange={(event) => setStartFrom(event.target.value as TemplateName)}>
							{TEMPLATES.map(({ name, label }) => (
								<option key={name} value={name}>
									{label}
								</option>
							))}
						</select>
					</label>{' '}
					<Button type="submit" disabled={final || atLimit || open !== null}>
						New automation
					</Button>
					{atLimit && (
						<p>This server has {data.automations.length} automations, the most it may. Delete one to make another.</p>
					)}
				</form>
			)}
			{data.automations.length === 0 ? (
				<p>This server has no automations yet.</p>
			) : (
				<ul className="automations">
					{data.automations.map((automation) =>
						open?.id === automation.id ? (
							<li key={automation.id} className="automation">
								{editorFor(open.draft, automation)}
							</li>
						) : (
							<Automation
								key={automation.id}
								automation={automation}
								names={names}
								botWarning={botRoleWarning(rolesChangedBy(automation.spec), data)}
								busy={busy?.id === automation.id}
								problem={problem?.id === automation.id ? problem.problem : null}
								confirming={confirming === automation.id}
								final={final}
								onSwitch={() =>
									void act(automation, 'switching', () =>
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
									void act(automation, 'deleting', () => deleteAutomation(guildId, automation.id, fetchFn))
								}
								onEdit={(() => {
									const draft = automation.editable ? draftOf(automation.name, automation.spec) : null;
									return draft && open === null && !final
										? () => {
												setSaid('');
												setBackTo(null);
												setEditing({ id: automation.id, draft });
											}
										: undefined;
								})()}
								focusEdit={backTo === automation.id}
							/>
						),
					)}
				</ul>
			)}
		</>
	);
}
