import { useEffect, useId, useState, type FormEvent } from 'react';
import type { RequestProblem } from './api.ts';
import { problemText } from './bridgeSettings.ts';
import {
	loadPlayers,
	memberText,
	pictureChoices,
	pictureRefusedText,
	removeLink,
	setPicture,
	type BridgePlayers as Players,
} from './bridgePlayers.ts';
import { Button, Field, FormOutcome, LoadProblem, PageSection, TableScroll, VisuallyHidden } from './ui.tsx';

type Loaded =
	{ state: 'loading' } | { state: 'problem'; problem: RequestProblem } | { state: 'ready'; players: Players };

type Outcome = { kind: 'saved' | 'problem'; text: string } | null;

// The day only, in the viewer's own way of writing dates; the exact time is the tooltip.
function LinkedOn({ at }: { at: number }) {
	const date = new Date(at);
	return (
		<time dateTime={date.toISOString()} title={date.toLocaleString()}>
			{date.toLocaleDateString(undefined, { dateStyle: 'medium' })}
		</time>
	);
}

/**
 * A Minecraft server's pictures for players and its members' links (decision
 * 0038, P8), under its settings: loaded on their own, so the settings don't
 * wait on Discord naming the members. Each write answers the whole list,
 * so one runs at a time: an answer arriving last would bring back what
 * another changed.
 */
export function BridgePlayersSection({
	guildId,
	bridgeId,
	fetchFn,
}: {
	guildId: string;
	bridgeId: string;
	fetchFn?: typeof fetch;
}) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [busy, setBusy] = useState(false);
	const [name, setName] = useState('');
	const [picture, setPictureChoice] = useState('generated');
	const [pictureOutcome, setPictureOutcome] = useState<Outcome>(null);
	const [linkOutcome, setLinkOutcome] = useState<Outcome>(null);
	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);
	const picturesId = useId();
	const linksId = useId();

	useEffect(() => {
		let stale = false;
		void loadPlayers(guildId, bridgeId, fetchFn).then((answer) => {
			if (stale) return;
			setLoaded(answer.ok ? { state: 'ready', players: answer.value } : { state: 'problem', problem: answer.problem });
		});
		return () => {
			stale = true;
		};
	}, [guildId, bridgeId, fetchFn, attempt]);

	if (loaded.state !== 'ready') {
		return loaded.state === 'loading' ? (
			<p>Loading its players…</p>
		) : (
			<LoadProblem
				text={problemText(loaded.problem)}
				way={{
					retry: () => {
						setLoaded({ state: 'loading' });
						setAttempt((count) => count + 1);
					},
				}}
			/>
		);
	}

	const { players } = loaded;
	const choices = pictureChoices(players.generatedPictures);
	const labelOf = (value: string) => choices.find(([choice]) => choice === value)?.[1] ?? value;

	// An empty picture removes the player's.
	const savePicture = async (change: { name: string; picture: string }, saved: string) => {
		setBusy(true);
		setPictureOutcome(null);
		setLinkOutcome(null);
		const answer = await setPicture(guildId, bridgeId, change, fetchFn);
		setBusy(false);
		if (answer.ok) {
			setLoaded({ state: 'ready', players: answer.players });
			setPictureOutcome({ kind: 'saved', text: saved });
			return true;
		}
		const text =
			'refused' in answer
				? answer.refused.map((refusal) => pictureRefusedText(refusal, players.maxPictures)).join(' ')
				: problemText(answer.problem);
		setPictureOutcome({ kind: 'problem', text: `That picture wasn't saved. ${text}` });
		return false;
	};

	const onSubmit = async (event: FormEvent) => {
		event.preventDefault();
		const saved = await savePicture(
			{ name, picture },
			"Saved. Its helper applies it as soon as it's connected to the bot.",
		);
		if (saved) setName('');
	};

	const unlink = async (player: string) => {
		setBusy(true);
		setPictureOutcome(null);
		setLinkOutcome(null);
		const answer = await removeLink(guildId, bridgeId, player, fetchFn);
		setBusy(false);
		if (answer.ok) {
			setLoaded({ state: 'ready', players: answer.value });
			setLinkOutcome({ kind: 'saved', text: `Removed ${player}'s link.` });
		} else setLinkOutcome({ kind: 'problem', text: problemText(answer.problem) });
	};

	return (
		<>
			<PageSection headingId={picturesId} title="Pictures for players">
				<p>
					A player listed here gets their picture instead of the default above, over any the helper's config sets for
					them, unless they've linked their account and chosen their own. At most {players.maxPictures} players.
				</p>
				{players.pictures.length === 0 ? (
					<p>None yet.</p>
				) : (
					<TableScroll>
						<table>
							<thead>
								<tr>
									<th>Player</th>
									<th>Picture</th>
									<th>
										<VisuallyHidden>Remove</VisuallyHidden>
									</th>
								</tr>
							</thead>
							<tbody>
								{players.pictures.map((player) => (
									<tr key={player.name}>
										<td>{player.name}</td>
										<td>{labelOf(player.picture)}</td>
										<td>
											<Button
												type="button"
												disabled={busy}
												aria-label={`Remove ${player.name}'s picture`}
												onClick={() =>
													void savePicture({ name: player.name, picture: '' }, `Removed ${player.name}'s picture.`)
												}
											>
												Remove
											</Button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</TableScroll>
				)}
				<form onSubmit={(event) => void onSubmit(event)}>
					<Field>
						<label>
							Player's Minecraft name{' '}
							<input
								required
								maxLength={16}
								disabled={busy}
								value={name}
								onChange={(event) => setName(event.target.value)}
							/>
						</label>
					</Field>
					<Field>
						<label>
							Their picture{' '}
							<select disabled={busy} value={picture} onChange={(event) => setPictureChoice(event.target.value)}>
								{choices.map(([value, label]) => (
									<option key={value} value={value}>
										{label}
									</option>
								))}
							</select>
						</label>
					</Field>
					<Button type="submit" disabled={busy}>
						Set their picture
					</Button>
				</form>
				<FormOutcome outcome={pictureOutcome} />
			</PageSection>
			<PageSection headingId={linksId} title="Linked players">
				<p>
					Members who proved a Minecraft name is theirs by typing a code in game. Removing a link puts that player back
					on the pictures above; they can link again.
				</p>
				{players.links.length === 0 ? (
					<p>No one has linked a player yet.</p>
				) : (
					<TableScroll>
						<table>
							<thead>
								<tr>
									<th>Player</th>
									<th>Discord member</th>
									<th>Linked</th>
									<th>
										<VisuallyHidden>Remove</VisuallyHidden>
									</th>
								</tr>
							</thead>
							<tbody>
								{players.links.map((link) => (
									<tr key={link.name}>
										<td>{link.name}</td>
										<td>{memberText(link.member)}</td>
										<td>
											<LinkedOn at={link.linkedAt} />
										</td>
										<td>
											<Button
												type="button"
												disabled={busy}
												aria-label={`Remove ${link.name}'s link`}
												onClick={() => void unlink(link.name)}
											>
												Remove
											</Button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</TableScroll>
				)}
				<FormOutcome outcome={linkOutcome} />
			</PageSection>
		</>
	);
}
