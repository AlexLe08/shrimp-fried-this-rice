import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { RequestProblem } from './api.ts';
import {
	loadPairingForm,
	pair,
	problemText,
	refusalText,
	type Paired,
	type PairingForm,
	type PairingRefusal,
	type PairingStop,
} from './pairing.ts';
import { HOME_PATH } from './routes.ts';
import { Button, CopyText, Field, FormOutcome, LoadProblem, Notice, PageSection } from './ui.tsx';

type Shown =
	| { state: 'loading' }
	| { state: 'stopped'; problem: RequestProblem | PairingStop }
	| { state: 'form'; form: PairingForm; refusal: PairingRefusal | null }
	| { state: 'paired'; paired: Paired };

// A send whose token is gone, or may be: sent twice, or no answer, so the
// bot may have paired it. The form comes back only by loading it again.
type SendProblem = 'too-many-requests' | 'sent' | 'unreachable' | 'failed';

const SEND_PROBLEM_TEXT: Record<SendProblem, string> = {
	'too-many-requests': 'Too many requests. Wait a minute, then send it again.',
	sent: problemText({ problem: 'sent' }),
	unreachable:
		"The bot didn't answer, so it may have paired it. Look on its Minecraft servers before loading the form again.",
	failed:
		'Something went wrong, and it may have paired it. Look on its Minecraft servers before loading the form again.',
};

function ChannelSelect({
	label,
	value,
	choices,
	onChange,
}: {
	label: string;
	value: string;
	choices: PairingForm['choices'];
	onChange: (value: string) => void;
}) {
	return (
		<Field>
			<label>
				{label}{' '}
				<select required value={value} onChange={(event) => onChange(event.target.value)}>
					<option value="">Pick a channel</option>
					{choices.map((choice) => (
						<option key={choice.id} value={choice.id}>
							#{choice.name}
						</option>
					))}
				</select>
			</label>
		</Field>
	);
}

/**
 * The config for the helper, shown this once (decision 0038, item 7): held in
 * the page's memory only, never in its address or storage, so it's gone on a
 * reload, as the bot keeps only the keys derived from its secret.
 */
function PairedConfig({ paired }: { paired: Paired }) {
	const said = useRef<HTMLElement>(null);
	useEffect(() => said.current?.focus(), []);
	return (
		<>
			<Notice kind="saved" ref={said} tabIndex={-1}>
				{paired.serverName} is paired.
			</Notice>
			<p>
				This is the config for <code>mcbridge</code>, the helper beside the Minecraft server.{' '}
				<strong>It's shown only this once.</strong> Save it as <code>mcbridge.json</code>, fill in <code>logPath</code>{' '}
				(the server's <code>logs/latest.log</code>), and keep it private (<code>chmod 600</code>): anyone with it can
				post in its channels and receive its chat.
			</p>
			<p>
				Or, once it's saved, run{' '}
				<code>npm run mcbridge -- init --server &lt;the server's folder&gt; --config mcbridge.json</code> in the
				repository folder: it fills in <code>logPath</code> and offers to turn on RCON in <code>server.properties</code>
				, which two-way chat needs.
			</p>
			<CopyText label="mcbridge.json" rows={16} text={JSON.stringify(paired.config, null, 2)} />
			<p>
				Messages posted in the chat channel go into the game once the helper first connects, when the bot announces it
				there. Consider telling the channel beforehand, and saying so in its topic.
			</p>
		</>
	);
}

/**
 * Pairing a Minecraft server with this Discord server (decision 0038, P6),
 * for its admins: a name and the chat and alerts channels, then the helper's
 * config, shown once. The bot uses the form's token up before pairing, so a
 * double click or a retry can't pair twice.
 */
export function PairingPage({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch }) {
	const [shown, setShown] = useState<Shown>({ state: 'loading' });
	const [values, setValues] = useState({ serverName: '', chat: '', alerts: '' });
	const [sending, setSending] = useState(false);
	const [sendProblem, setSendProblem] = useState<SendProblem | null>(null);
	// Bumped to load the form again, keeping what was typed.
	const [attempt, setAttempt] = useState(0);

	// A channel no longer offered can't stay picked: the select would show
	// "Pick a channel" while sending the old one.
	const showForm = (form: PairingForm, refusal: PairingRefusal | null) => {
		const offered = (id: string) => (form.choices.some((choice) => choice.id === id) ? id : '');
		setValues((now) => ({ ...now, chat: offered(now.chat), alerts: offered(now.alerts) }));
		setShown({ state: 'form', form, refusal });
	};

	useEffect(() => {
		let stale = false;
		void loadPairingForm(guildId, fetchFn).then((answer) => {
			if (stale) return;
			setSendProblem(null);
			if (answer.ok) showForm(answer.form, null);
			else setShown({ state: 'stopped', problem: answer.problem });
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, attempt]);

	const loadAgain = () => {
		setShown({ state: 'loading' });
		setAttempt((count) => count + 1);
	};

	const onSubmit = async (event: FormEvent, form: PairingForm) => {
		event.preventDefault();
		setSending(true);
		setSendProblem(null);
		const answer = await pair(guildId, { token: form.token, ...values }, fetchFn);
		setSending(false);
		if (answer.ok) setShown({ state: 'paired', paired: answer.paired });
		else if ('refusal' in answer) showForm(answer.form, answer.refusal);
		else {
			const { problem } = answer;
			if (problem === 'too-many-requests' || problem === 'unreachable' || problem === 'failed') setSendProblem(problem);
			else if (typeof problem === 'object' && problem.problem === 'sent') setSendProblem('sent');
			else setShown({ state: 'stopped', problem });
		}
	};

	const back = (
		<p>
			<a href={`/app/servers/${guildId}/minecraft`}>Back to its Minecraft servers</a>
		</p>
	);

	if (shown.state === 'loading') return <p>Loading your channels…</p>;

	if (shown.state === 'stopped') {
		const { problem } = shown;
		return (
			<LoadProblem
				text={problemText(problem)}
				way={
					typeof problem === 'object'
						? { href: `/app/servers/${guildId}/minecraft`, label: 'Go to its Minecraft servers' }
						: problem === 'signed-out' || problem === 'not-found'
							? { href: HOME_PATH, label: 'Go to the dashboard' }
							: { retry: loadAgain }
				}
			/>
		);
	}

	if (shown.state === 'paired') {
		return (
			<>
				<PairedConfig paired={shown.paired} />
				{back}
			</>
		);
	}

	const { form, refusal } = shown;
	// Its token is used up or may be: sending again would only be refused.
	const spent = sendProblem !== null && sendProblem !== 'too-many-requests';
	return (
		<>
			{form.choices.length === 0 ? (
				<p>There's no channel to pick: you need View Channel and Manage Webhooks in a text or announcement channel.</p>
			) : (
				<PageSection headingId="pairing-heading" title="The Minecraft server">
					<form onSubmit={(event) => void onSubmit(event, form)}>
						<Field hint="Shown on its posts in Discord and in game.">
							<label>
								Name{' '}
								<input
									required
									maxLength={80}
									value={values.serverName}
									onChange={(event) => setValues({ ...values, serverName: event.target.value })}
								/>
							</label>
						</Field>
						<ChannelSelect
							label="Chat channel, where game chat is posted and whose messages go into the game"
							value={values.chat}
							choices={form.choices}
							onChange={(chat) => setValues({ ...values, chat })}
						/>
						<ChannelSelect
							label="Alerts channel, for the server starting, stopping and crashing (may be the same channel)"
							value={values.alerts}
							choices={form.choices}
							onChange={(alerts) => setValues({ ...values, alerts })}
						/>
						<p>
							The bot needs View Channel and Manage Webhooks in both, and Read Message History and Add Reactions in the
							chat channel. It makes a webhook in each, and reacts ⛔ to messages posted in the chat channel while they
							can't reach the game: the server is down, its helper can't put them in, or its helper isn't connected.
						</p>
						<Button type="submit" disabled={sending || spent}>
							{sending ? 'Pairing…' : 'Pair'}
						</Button>
						<FormOutcome
							outcome={
								sendProblem
									? { kind: 'problem', text: SEND_PROBLEM_TEXT[sendProblem] }
									: refusal && { kind: 'problem', text: refusalText(refusal, form.choices) }
							}
						/>
						{spent && (
							<Button type="button" onClick={loadAgain}>
								Load the form again
							</Button>
						)}
					</form>
				</PageSection>
			)}
			{back}
		</>
	);
}
