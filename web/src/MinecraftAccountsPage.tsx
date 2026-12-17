import { useEffect, useId, useState, type FormEvent } from 'react';
import type { RequestProblem } from './api.ts';
import {
	LINK_PICTURES,
	SKIN_PLACE,
	choosePicture,
	getLinkCode,
	loadAccounts,
	unlink,
	type AccountLink,
	type Accounts,
	type CodeRefusal,
	type LinkCode,
	type LinkPicture,
	type PictureRefusal,
} from './minecraftAccounts.ts';
import { HOME_PATH } from './routes.ts';
import { Button, Field, FormOutcome, LoadProblem, Notice, PageSection, TableScroll, VisuallyHidden } from './ui.tsx';

type Loaded = { state: 'loading' } | { state: 'problem'; problem: RequestProblem } | ({ state: 'ready' } & Accounts);

type Outcome = { kind: 'saved' | 'problem'; text: string } | null;

function requestProblemText(problem: RequestProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. This page is for members of a server the bot is in. If that's you, Discord may not have answered: try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

function codeProblemText(problem: RequestProblem | CodeRefusal): string {
	switch (problem) {
		case 'name':
			return 'A Minecraft name is 1 to 16 letters A to Z, digits or underscores.';
		case 'bridge':
			return 'That Minecraft server is no longer paired here. Reload the page and pick one listed.';
		// The code limit's 429 and the dashboard's own read alike (api.ts); asking
		// for codes is far likelier, and waiting a few minutes clears both.
		case 'too-many-requests':
			return 'You’ve asked for several codes in the last few minutes. Wait a few minutes, then try again.';
		default:
			return requestProblemText(problem);
	}
}

function pictureProblemText(problem: RequestProblem | PictureRefusal): string {
	switch (problem) {
		case 'picture':
			return 'Pick one of the pictures listed.';
		case 'link':
			return 'That Minecraft account isn’t linked to you here any more.';
		default:
			return requestProblemText(problem);
	}
}

const PICTURE_NAMES: Record<LinkPicture, string> = {
	discord: 'Your Discord picture',
	skin: 'Your skin’s face',
	generated: 'A generated picture',
	default: 'The Minecraft server’s choice',
};

/** What `default` gives the player, as the helper's avatarFor would. */
function serverPictureText(serverPicture: string | null): string {
	if (serverPicture === null) return 'set in the Minecraft server’s own config';
	if (serverPicture === 'none') return 'no picture (the webhook’s own)';
	if (serverPicture === 'skin') return 'your skin’s face';
	return 'a generated picture';
}

// The day only, in the viewer's own way of writing dates; the exact time is the tooltip.
function LinkedOn({ at }: { at: number }) {
	const date = new Date(at);
	return (
		<time dateTime={date.toISOString()} title={date.toLocaleString()}>
			{date.toLocaleDateString(undefined, { dateStyle: 'medium' })}
		</time>
	);
}

function Preview({ src }: { src: string }) {
	return <img src={src} alt="" width={64} height={64} />;
}

// A skin's face only once asked for: it loads from mc-heads.net, which then
// sees the member's IP address and the account's UUID (the owner's call,
// 2026-11-30). The page's policy allows the host (public/_headers); this is
// what keeps it from loading unasked.
function SkinPreview({ src, showSkins }: { src: string; showSkins: boolean }) {
	return showSkins ? <Preview src={src} /> : <>(preview not loaded)</>;
}

/** Each choice's preview beside its name, as the helper would post it. */
function ChoicePreview({
	choice,
	link,
	discordPicture,
	showSkins,
}: {
	choice: LinkPicture;
	link: AccountLink;
	discordPicture: string;
	showSkins: boolean;
}) {
	switch (choice) {
		case 'discord':
			return <Preview src={discordPicture} />;
		case 'skin':
			return <SkinPreview src={link.previews.skin} showSkins={showSkins} />;
		case 'generated':
			return <Preview src={link.previews.generated} />;
		case 'default':
			return (
				<>
					({serverPictureText(link.serverPicture)}
					{link.previews.server !== null && (
						<>
							{' '}
							{/* By where it loads from, so a skin never loads unasked whatever the choice is called. */}
							{link.previews.server.startsWith(SKIN_PLACE) ? (
								<SkinPreview src={link.previews.server} showSkins={showSkins} />
							) : (
								<Preview src={link.previews.server} />
							)}
						</>
					)}
					)
				</>
			);
	}
}

/** One linked name's picture: its own form, saved on its own. */
function PictureForm({
	link,
	save,
	busy,
	discordPicture,
	showSkins,
}: {
	link: AccountLink;
	save: (picture: LinkPicture) => Promise<Outcome>;
	/** Another request is changing the links: its answer replaces the list, so this one waits. */
	busy: boolean;
	discordPicture: string;
	showSkins: boolean;
}) {
	const [picture, setPicture] = useState<LinkPicture>(link.picture);
	const [saving, setSaving] = useState(false);
	const [outcome, setOutcome] = useState<Outcome>(null);
	const name = useId();

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setSaving(true);
		setOutcome(await save(picture));
		setSaving(false);
	};

	return (
		<form onSubmit={(event) => void submit(event)}>
			<fieldset>
				<legend>
					{link.name} on {link.serverName}
				</legend>
				{LINK_PICTURES.map((choice) => (
					<p key={choice}>
						<label>
							<input
								type="radio"
								name={name}
								value={choice}
								checked={picture === choice}
								onChange={() => setPicture(choice)}
							/>{' '}
							{PICTURE_NAMES[choice]}{' '}
							<ChoicePreview choice={choice} link={link} discordPicture={discordPicture} showSkins={showSkins} />
						</label>
					</p>
				))}
				<Button type="submit" disabled={saving || busy || picture === link.picture}>
					Save
				</Button>
			</fieldset>
			<FormOutcome outcome={outcome} />
		</form>
	);
}

function LinkForm({
	bridges,
	getCode,
}: {
	bridges: Accounts['bridges'];
	getCode: (request: { bridge: string; name: string }) => Promise<Outcome>;
}) {
	const [bridge, setBridge] = useState(bridges[0]?.id ?? '');
	const [name, setName] = useState('');
	const [asking, setAsking] = useState(false);
	const [outcome, setOutcome] = useState<Outcome>(null);
	const only = bridges.length === 1 ? bridges[0] : undefined;

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setAsking(true);
		setOutcome(await getCode({ bridge, name }));
		setAsking(false);
	};

	return (
		<form onSubmit={(event) => void submit(event)}>
			{only ? (
				<p>
					On <strong>{only.serverName}</strong>
				</p>
			) : (
				<Field>
					<label>
						Minecraft server{' '}
						<select value={bridge} onChange={(event) => setBridge(event.target.value)}>
							{bridges.map((choice) => (
								<option key={choice.id} value={choice.id}>
									{choice.serverName}
								</option>
							))}
						</select>
					</label>
				</Field>
			)}
			<Field>
				<label>
					Your Minecraft name{' '}
					<input required maxLength={16} value={name} onChange={(event) => setName(event.target.value)} />
				</label>
			</Field>
			<Button type="submit" disabled={asking}>
				Get a code
			</Button>
			<FormOutcome outcome={outcome} />
		</form>
	);
}

/**
 * My Minecraft accounts (decisions 0007 and 0014, moved to `/app` by
 * decision 0038's P4): any member's own links on this server's Minecraft
 * servers, each to unlink, the picture shown with their chat in Discord, and
 * a code to link another. A code is in its request's answer alone, held here
 * in memory, so a reload doesn't show it again.
 */
export function MinecraftAccountsPage({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [code, setCode] = useState<LinkCode | null>(null);
	const [unlinking, setUnlinking] = useState<string | null>(null);
	// Picture saves under way. Each answer is the whole list, so no two writes
	// overlap: an answer arriving last would bring back what another changed.
	const [savingPictures, setSavingPictures] = useState(0);
	// Skin previews, off until asked for on each visit, as the bot's page was.
	const [showSkins, setShowSkins] = useState(false);
	const [unlinkProblem, setUnlinkProblem] = useState<Outcome>(null);
	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);
	const linkedId = useId();
	const picturesId = useId();
	const linkId = useId();

	useEffect(() => {
		let stale = false;
		void loadAccounts(guildId, fetchFn).then((answer) => {
			if (stale) return;
			setLoaded(answer.ok ? { state: 'ready', ...answer.value } : { state: 'problem', problem: answer.problem });
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, attempt]);

	if (loaded.state === 'loading') return <p>Loading your Minecraft accounts…</p>;

	if (loaded.state === 'problem') {
		const final = loaded.problem === 'signed-out' || loaded.problem === 'not-found';
		return (
			<LoadProblem
				text={requestProblemText(loaded.problem)}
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

	const keyOf = (link: AccountLink) => `${link.bridgeId}/${link.name}`;

	const removeLink = async (link: AccountLink) => {
		setUnlinking(keyOf(link));
		setUnlinkProblem(null);
		const answer = await unlink(guildId, { bridge: link.bridgeId, name: link.name }, fetchFn);
		setUnlinking(null);
		if (answer.ok) setLoaded({ state: 'ready', ...answer.value });
		else setUnlinkProblem({ kind: 'problem', text: requestProblemText(answer.problem) });
	};

	const savePicture = async (link: AccountLink, picture: LinkPicture): Promise<Outcome> => {
		setSavingPictures((count) => count + 1);
		const answer = await choosePicture(guildId, { bridge: link.bridgeId, name: link.name, picture }, fetchFn);
		setSavingPictures((count) => count - 1);
		if (answer.ok) {
			setLoaded({ state: 'ready', ...answer.value });
			return { kind: 'saved', text: 'Saved.' };
		}
		return { kind: 'problem', text: pictureProblemText(answer.problem) };
	};

	const askForCode = async (request: { bridge: string; name: string }): Promise<Outcome> => {
		setCode(null);
		const answer = await getLinkCode(guildId, request, fetchFn);
		if (answer.ok) {
			// Said above the sections, where it stays until the next request.
			setCode(answer.value);
			return null;
		}
		return { kind: 'problem', text: codeProblemText(answer.problem) };
	};

	return (
		<>
			<div aria-live="polite">
				{code && (
					<Notice kind="saved">
						Type <code>!link {code.code}</code> in chat on <strong>{code.serverName}</strong>, logged in as{' '}
						{code.player}, within {code.minutes} minutes. It works once; if it runs out, get another here. It isn't
						shown again once you leave this page.
					</Notice>
				)}
			</div>
			<PageSection headingId={linkedId} title="Linked accounts">
				{loaded.links.length === 0 ? (
					<p>You haven't linked a Minecraft account here yet.</p>
				) : (
					<TableScroll>
						<table>
							<thead>
								<tr>
									<th>Player</th>
									<th>Minecraft server</th>
									<th>Linked</th>
									<th>Picture in Discord</th>
									<th>
										<VisuallyHidden>Unlink</VisuallyHidden>
									</th>
								</tr>
							</thead>
							<tbody>
								{loaded.links.map((link) => (
									<tr key={keyOf(link)}>
										<td>{link.name}</td>
										<td>{link.serverName}</td>
										<td>
											<LinkedOn at={link.linkedAt} />
										</td>
										<td>{PICTURE_NAMES[link.picture]}</td>
										<td>
											<Button
												type="button"
												disabled={unlinking !== null || savingPictures > 0}
												aria-label={`Unlink ${link.name} on ${link.serverName}`}
												onClick={() => void removeLink(link)}
											>
												Unlink
											</Button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</TableScroll>
				)}
				<FormOutcome outcome={unlinkProblem} />
			</PageSection>
			{loaded.links.length > 0 && (
				<PageSection headingId={picturesId} title="Pictures in Discord">
					<p>Choose the picture shown beside your chat from each Minecraft account in Discord.</p>
					<p>
						{showSkins ? (
							<Button type="button" onClick={() => setShowSkins(false)}>
								Hide skin previews
							</Button>
						) : (
							<>
								<Button type="button" onClick={() => setShowSkins(true)}>
									Show skin previews
								</Button>{' '}
								They load from mc-heads.net, which then sees your IP address and these accounts.
							</>
						)}
					</p>
					{loaded.links.map((link) => (
						<PictureForm
							key={keyOf(link)}
							link={link}
							save={(picture) => savePicture(link, picture)}
							busy={unlinking !== null || savingPictures > 0}
							discordPicture={loaded.discordPicture}
							showSkins={showSkins}
						/>
					))}
				</PageSection>
			)}
			<PageSection headingId={linkId} title="Link an account">
				{loaded.bridges.length === 0 ? (
					<p>This server has no Minecraft servers paired with the bot.</p>
				) : (
					<>
						<p>
							You prove a Minecraft name is yours by typing a code in that Minecraft server's chat while logged in as
							it. The server must be in online mode. Linking a name someone else had linked moves it to you.
						</p>
						<LinkForm bridges={loaded.bridges} getCode={askForCode} />
					</>
				)}
			</PageSection>
		</>
	);
}
