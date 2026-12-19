import { useEffect, useState, type FormEvent } from 'react';
import type { RequestProblem } from './api.ts';
import {
	PICTURE_CHOICES,
	POST_KINDS,
	POST_LABELS,
	formOf,
	loadBridgeSettings,
	missingText,
	problemText,
	refusedText,
	saveBridgeSettings,
	type BridgeSettings,
	type SettingsField,
	type SettingsForm,
} from './bridgeSettings.ts';
import { BridgePlayersSection } from './BridgePlayersSection.tsx';
import { HOME_PATH } from './routes.ts';
import { Button, Field, FormOutcome, LoadProblem, Notice, PageHeader } from './ui.tsx';

type Loaded =
	| { state: 'loading' }
	| { state: 'problem'; problem: RequestProblem }
	| { state: 'ready'; bridge: BridgeSettings; form: SettingsForm };

type Outcome = 'saved' | { refused: SettingsField[] } | RequestProblem;

function outcomeOf(outcome: Outcome | null, bridge: BridgeSettings) {
	if (outcome === null) return null;
	if (outcome === 'saved') {
		return { kind: 'saved', text: "Saved. Its helper applies them as soon as it's connected to the bot." } as const;
	}
	if (typeof outcome === 'object') {
		const why = outcome.refused.map((field) => refusedText(field, bridge.gapMinutes)).join(' ');
		return { kind: 'problem', text: `Nothing was saved. ${why}` } as const;
	}
	return { kind: 'problem', text: problemText(outcome) } as const;
}

/**
 * A Minecraft server's settings (decision 0038, P7), for its Discord server's
 * admins: its name, the prefix and colour of Discord's messages in game, its
 * players' default picture, the kinds of post, and what the bot does with chat
 * that can't reach the game. Saved whole, as the bot's own page saved them, and
 * queued to its helper if it's connected. Its players' pictures and members'
 * links follow (P8), loaded on their own.
 */
export function BridgeSettingsPage({
	guildId,
	bridgeId,
	fetchFn,
}: {
	guildId: string;
	bridgeId: string;
	fetchFn?: typeof fetch;
}) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [saving, setSaving] = useState(false);
	const [outcome, setOutcome] = useState<Outcome | null>(null);
	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);
	const minecraftPath = `/app/servers/${guildId}/minecraft`;

	useEffect(() => {
		let stale = false;
		void loadBridgeSettings(guildId, bridgeId, fetchFn).then((answer) => {
			if (stale) return;
			setLoaded(
				answer.ok
					? { state: 'ready', bridge: answer.value, form: formOf(answer.value.settings) }
					: { state: 'problem', problem: answer.problem },
			);
		});
		return () => {
			stale = true;
		};
	}, [guildId, bridgeId, fetchFn, attempt]);

	if (loaded.state !== 'ready') {
		return (
			<>
				<PageHeader title="A Minecraft server's settings" />
				{loaded.state === 'loading' ? (
					<p>Loading its settings…</p>
				) : (
					<LoadProblem
						text={problemText(loaded.problem)}
						way={
							loaded.problem === 'signed-out'
								? { href: HOME_PATH, label: 'Go to the dashboard' }
								: loaded.problem === 'not-found'
									? { href: minecraftPath, label: 'Go to its Minecraft servers' }
									: {
											retry: () => {
												setLoaded({ state: 'loading' });
												setAttempt((count) => count + 1);
											},
										}
						}
					/>
				)}
			</>
		);
	}

	const { bridge, form } = loaded;
	const saved = bridge.settings;
	const edit = (change: Partial<SettingsForm>) => setLoaded({ ...loaded, form: { ...form, ...change } });
	const editDown = (change: Partial<SettingsForm['down']>) => edit({ down: { ...form.down, ...change } });
	const togglePost = (kind: (typeof POST_KINDS)[number], shown: boolean) =>
		edit({ hiddenPosts: shown ? form.hiddenPosts.filter((hidden) => hidden !== kind) : [...form.hiddenPosts, kind] });

	// The fields are locked while saving, as the answer replaces the form.
	const onSubmit = async (event: FormEvent) => {
		event.preventDefault();
		setSaving(true);
		setOutcome(null);
		const answer = await saveBridgeSettings(guildId, bridgeId, form, fetchFn);
		setSaving(false);
		if (answer.ok) {
			setLoaded({ state: 'ready', bridge: answer.bridge, form: formOf(answer.bridge.settings) });
			setOutcome('saved');
		} else setOutcome('refused' in answer ? { refused: answer.refused } : answer.problem);
	};

	return (
		<>
			<PageHeader title={`${saved.serverName}'s settings`}>
				<p>
					Its helper applies these as soon as it's connected to the bot, over its <code>mcbridge.json</code>'s name and
					picture and the default prefix and colour, and keeps them for when the bot is away.
				</p>
			</PageHeader>
			{bridge.markEmojiUnknown && (
				<Notice kind="problem">
					Discord doesn't know {saved.down.emoji} as an emoji, so the bot reacts ⛔ instead. Pick another one below.
				</Notice>
			)}
			{bridge.missingToMark.length > 0 && (
				<Notice kind="problem">{missingText(bridge.missingToMark, saved.down.emoji)}</Notice>
			)}
			<form onSubmit={(event) => void onSubmit(event)}>
				<Field hint="Shown in its alerts in Discord, and as the sender of posts that can't use a player's name.">
					<label>
						Name{' '}
						<input
							required
							maxLength={80}
							disabled={saving}
							value={form.serverName}
							onChange={(event) => edit({ serverName: event.target.value })}
						/>
					</label>
				</Field>
				<Field hint="Shown in game before each message from Discord, like [Discord].">
					<label>
						Prefix{' '}
						<input
							required
							maxLength={24}
							disabled={saving}
							value={form.prefix}
							onChange={(event) => edit({ prefix: event.target.value })}
						/>
					</label>
				</Field>
				<Field hint="A hex colour, like #5865F2, or a Minecraft colour name, like gold or dark_aqua.">
					<label>
						Colour of that prefix in game{' '}
						<input
							required
							maxLength={12}
							disabled={saving}
							value={form.colour}
							onChange={(event) => edit({ colour: event.target.value })}
						/>
					</label>
				</Field>
				<Field>
					<label>
						Players' picture in Discord, for players without one of their own{' '}
						<select
							disabled={saving}
							value={form.defaultPicture}
							onChange={(event) => edit({ defaultPicture: event.target.value })}
						>
							{PICTURE_CHOICES.map(([value, label]) => (
								<option key={value} value={value}>
									{label}
								</option>
							))}
						</select>
					</label>
				</Field>
				<fieldset disabled={saving}>
					<legend>Posted in its chat channel, besides chat (alerts have their own channel)</legend>
					{POST_KINDS.map((kind) => (
						<Field key={kind}>
							<label>
								<input
									type="checkbox"
									checked={!form.hiddenPosts.includes(kind)}
									onChange={(event) => togglePost(kind, event.target.checked)}
								/>{' '}
								{POST_LABELS[kind]}
							</label>
						</Field>
					))}
				</fieldset>
				<fieldset disabled={saving}>
					<legend>
						While messages posted in its chat channel can't reach the game (the server is down, its helper can't put
						them in through RCON, or its helper hasn't been connected to the bot for a minute or more)
					</legend>
					<Field>
						<label>
							<input
								type="checkbox"
								checked={form.down.reactions}
								onChange={(event) => editDown({ reactions: event.target.checked })}
							/>{' '}
							React to each message posted there
						</label>
					</Field>
					<Field>
						<label>
							With this emoji{' '}
							<input
								maxLength={32}
								value={form.down.emoji}
								onChange={(event) => editDown({ emoji: event.target.value })}
							/>
						</label>
					</Field>
					<Field>
						<label>
							<input
								type="checkbox"
								checked={form.down.notice}
								onChange={(event) => editDown({ notice: event.target.checked })}
							/>{' '}
							Say in the channel that they can't reach the game, and why, at the first message posted there while it is
						</label>
					</Field>
					<Field>
						<label>
							At most once every{' '}
							<input
								type="number"
								required
								min={bridge.gapMinutes.min}
								max={bridge.gapMinutes.max}
								value={form.down.noticeGapMinutes}
								onChange={(event) => editDown({ noticeGapMinutes: event.target.value })}
							/>{' '}
							minutes, however often that happens
						</label>
					</Field>
				</fieldset>
				<Button type="submit" disabled={saving}>
					{saving ? 'Saving…' : 'Save'}
				</Button>
				<FormOutcome outcome={outcomeOf(outcome, bridge)} />
			</form>
			<BridgePlayersSection guildId={guildId} bridgeId={bridgeId} {...(fetchFn && { fetchFn })} />
			<p>
				<a href={minecraftPath}>Back to its Minecraft servers</a>
			</p>
		</>
	);
}
