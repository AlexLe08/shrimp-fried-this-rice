import { useEffect, useRef, useState } from 'react';
import type { RequestProblem } from './api.ts';
import {
	loadRegenerateForm,
	problemText,
	regenerate,
	regenerateRefusalText,
	type ConfigStop,
	type RegenerateForm,
	type RegenerateRefusal,
	type Regenerated,
} from './bridgeConfig.ts';
import { HOME_PATH } from './routes.ts';
import { Button, CopyText, FormOutcome, LoadProblem, Notice, PageHeader } from './ui.tsx';
import { UndeletedWebhooks } from './UndeletedWebhooks.tsx';

type Shown =
	| { state: 'loading' }
	| { state: 'stopped'; problem: RequestProblem | ConfigStop }
	| { state: 'confirm'; form: RegenerateForm; refusal: RegenerateRefusal | null }
	| { state: 'regenerated'; regenerated: Regenerated };

// A send whose token is gone, or may be: sent twice, or no answer, so the
// bot may have regenerated it. The page comes back only by loading it again.
type SendProblem = 'too-many-requests' | 'sent' | 'unreachable' | 'failed';

const MAYBE_REGENERATED =
	'If it did, the old config no longer works and the new one is lost: load the page again and regenerate it once more to get a config that works.';

const SEND_PROBLEM_TEXT: Record<SendProblem, string> = {
	'too-many-requests': 'Too many requests. Wait a minute, then send it again.',
	sent: problemText({ problem: 'sent' }),
	unreachable: `The bot didn't answer, so it may have regenerated the config. ${MAYBE_REGENERATED}`,
	failed: `Something went wrong, and it may have regenerated the config. ${MAYBE_REGENERATED}`,
};

/**
 * The new config, shown this once (decision 0038, item 7): held in the page's
 * memory only, never in its address or storage, so it's gone on a reload, as
 * the bot keeps only the keys derived from its secret.
 */
function RegeneratedConfig({ regenerated }: { regenerated: Regenerated }) {
	const said = useRef<HTMLElement>(null);
	useEffect(() => said.current?.focus(), []);
	return (
		<>
			<Notice kind="saved" ref={said} tabIndex={-1}>
				The config is regenerated: the old one no longer works.
			</Notice>
			<UndeletedWebhooks webhooks={regenerated.undeleted} />
			<p>
				<strong>This one is shown only this once.</strong> In the helper's <code>mcbridge.json</code>, replace{' '}
				<code>webhooks</code> and <code>bot</code> with these, keeping the rest, then restart <code>mcbridge</code>.
			</p>
			<CopyText label="mcbridge.json" rows={16} text={JSON.stringify(regenerated.config, null, 2)} />
		</>
	);
}

/**
 * Regenerating a Minecraft server's config (decision 0038, P9), for its
 * Discord server's admins, if the config may have leaked: a new secret and
 * webhooks, the old ones deleted, and the new config shown once. The bot uses
 * the page's token up before regenerating, so a double click or a retry
 * can't revoke the config the first send showed.
 */
export function RegeneratePage({
	guildId,
	bridgeId,
	fetchFn,
}: {
	guildId: string;
	bridgeId: string;
	fetchFn?: typeof fetch;
}) {
	const [shown, setShown] = useState<Shown>({ state: 'loading' });
	const [sending, setSending] = useState(false);
	const [sendProblem, setSendProblem] = useState<SendProblem | null>(null);
	// Bumped to load the page again.
	const [attempt, setAttempt] = useState(0);
	const minecraftPath = `/app/servers/${guildId}/minecraft`;

	useEffect(() => {
		let stale = false;
		void loadRegenerateForm(guildId, bridgeId, fetchFn).then((answer) => {
			if (stale) return;
			setSendProblem(null);
			setShown(
				answer.ok
					? { state: 'confirm', form: answer.value, refusal: null }
					: { state: 'stopped', problem: answer.problem },
			);
		});
		return () => {
			stale = true;
		};
	}, [guildId, bridgeId, fetchFn, attempt]);

	const loadAgain = () => {
		setShown({ state: 'loading' });
		setAttempt((count) => count + 1);
	};

	const onRegenerate = async (form: RegenerateForm) => {
		setSending(true);
		setSendProblem(null);
		const answer = await regenerate(guildId, bridgeId, form.token, fetchFn);
		setSending(false);
		if (answer.ok) setShown({ state: 'regenerated', regenerated: answer.regenerated });
		else if ('refusal' in answer) {
			setShown({ state: 'confirm', form: { ...form, token: answer.token }, refusal: answer.refusal });
		} else {
			const { problem } = answer;
			if (problem === 'too-many-requests' || problem === 'unreachable' || problem === 'failed') setSendProblem(problem);
			else if (typeof problem === 'object' && problem.problem === 'sent') setSendProblem('sent');
			else setShown({ state: 'stopped', problem });
		}
	};

	const back = (
		<p>
			<a href={minecraftPath}>Back to its Minecraft servers</a>
		</p>
	);

	if (shown.state === 'loading' || shown.state === 'stopped') {
		return (
			<>
				<PageHeader title="Regenerate a Minecraft server's config" />
				{shown.state === 'loading' ? (
					<p>Loading…</p>
				) : (
					<LoadProblem
						text={problemText(shown.problem)}
						way={
							shown.problem === 'signed-out'
								? { href: HOME_PATH, label: 'Go to the dashboard' }
								: shown.problem === 'not-found' || typeof shown.problem === 'object'
									? { href: minecraftPath, label: 'Go to its Minecraft servers' }
									: { retry: loadAgain }
						}
					/>
				)}
			</>
		);
	}

	if (shown.state === 'regenerated') {
		return (
			<>
				<PageHeader title={`${shown.regenerated.serverName}'s config regenerated`} />
				<RegeneratedConfig regenerated={shown.regenerated} />
				{back}
			</>
		);
	}

	const { form, refusal } = shown;
	// Its token is used up or may be: sending again would only be refused.
	const spent = sendProblem !== null && sendProblem !== 'too-many-requests';
	return (
		<>
			<PageHeader title={`Regenerate ${form.serverName}'s config`} />
			<p>
				Do this if its <code>mcbridge.json</code> may have leaked: anyone with it can post in its channels and receive
				its chat. Regenerating replaces the config's secret and both webhooks, and deletes the old webhooks, so the old
				config stops working at once.
			</p>
			<p>
				Its helper stops posting in Discord and reaching the bot until you put the new config in place and restart it.
				The new config is shown only once.
			</p>
			<Button type="button" kind="danger" disabled={sending || spent} onClick={() => void onRegenerate(form)}>
				{sending ? 'Regenerating…' : 'Regenerate'}
			</Button>
			<FormOutcome
				outcome={
					sendProblem
						? { kind: 'problem', text: SEND_PROBLEM_TEXT[sendProblem] }
						: refusal && { kind: 'problem', text: regenerateRefusalText(refusal) }
				}
			/>
			{spent && (
				<Button type="button" onClick={loadAgain}>
					Load the page again
				</Button>
			)}
			{back}
		</>
	);
}
