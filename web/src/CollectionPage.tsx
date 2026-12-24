import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { catalogPagePath } from './catalog.ts';
import { CollectionGrid } from './CollectionGrid.tsx';
import { MemberSummary } from './MemberSummary.tsx';
import {
	isViewerPage,
	collectionUrl,
	decodeTicks,
	joinCollection,
	memberLabel,
	sendTicks,
	type CollectionsProblem,
	type ViewerPage,
} from './collections.ts';
import { MAX_PINS, everyoneShown, gridColumns, loadPins, pinsKey, rankMembers, savePins } from './columns.ts';
import { isFinal, openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';
import {
	followTarget,
	needsSettings,
	pendingBatch,
	saveMemberEntries,
	saveProblemText,
	savedText,
	settingsPath,
	takeOutMember,
	takenOutText,
	type EditTarget,
} from './moderation.ts';
import { problemText } from './problemText.ts';
import { TickQueue, type TickNotice } from './ticks.ts';
import { Button, ButtonRow, ConnectionStatus, FormOutcome, Hint, Notice, PageHeader, PageSection } from './ui.tsx';
import { HOME_PATH } from './routes.ts';
import { useLeaveGuard } from './navigation.ts';

/**
 * A moderator's edit of one member's entries (decision 0024): the changes
 * wait for a Save. The member is followed by when they joined, as places
 * shift when someone leaves. `saved` once the bot took the Save: the changes
 * stay shown until the stream's data has them.
 */
interface MemberEdit {
	target: EditTarget;
	label: string;
	/** Item id to whether the member has it, as the moderator set it. */
	pending: ReadonlyMap<number, boolean>;
	saving: boolean;
	saved: boolean;
	/** Take out of the collection: asked to confirm, then sent (decision 0024). */
	takeOut: 'idle' | 'confirming' | 'taking';
}

interface EditMessage {
	text: string;
	ok: boolean;
	/** Linking the server settings page, where an admin fixes the notices channel. */
	settings: boolean;
}

const LIVE_TEXT: Record<LiveStatus, string> = {
	connecting: 'Connecting…',
	live: 'Live: changes show here as they happen.',
	restarting: 'The bot is restarting. This page reconnects by itself.',
	reconnecting: 'The live connection dropped. Reconnecting…',
	polling: 'Not live: the page reloads the data every 30 seconds while it tries to reconnect.',
	'signed-out': "You're signed out, so this page has stopped updating. Sign in on the dashboard, then open it again.",
	'not-found':
		"This collection isn't there any more, or you're no longer a member of its server. The page has stopped updating.",
	outdated:
		"This page can't show what the bot sent, so it has stopped updating. The dashboard may have been updated: reload the page, in a minute if it shows this again.",
};

function noticeText(notice: TickNotice): string {
	if ('skipped' in notice) {
		return `${notice.skipped === 1 ? 'An item was' : `${notice.skipped} items were`} deleted from the collection meanwhile, so not saved.`;
	}
	return `Your last change wasn't saved and has been undone. ${problemText(notice.problem)}`;
}

type Joining =
	{ state: 'idle' } | { state: 'joining' } | { state: 'joined' } | { state: 'problem'; problem: CollectionsProblem };

export interface CollectionPageProps {
	guildId: string;
	collectionId: number;
	fetchFn?: typeof fetch;
	EventSourceImpl?: typeof EventSource;
	storage?: Storage;
}

/**
 * A collection at /app/servers/<id>/collections/<id>: every member's progress
 * in the summary, a grid of the viewer's own column and the others' (those
 * they pin, past MAX_PINS members), and the viewer ticking their own items
 * once they've joined, kept live over the bot's stream (decision 0020).
 */
export function CollectionPage({ guildId, collectionId, fetchFn, EventSourceImpl, storage }: CollectionPageProps) {
	const [data, setData] = useState<ViewerPage | null>(null);
	const [status, setStatus] = useState<LiveStatus>('connecting');
	const [queue] = useState(() => new TickQueue((batch) => sendTicks(guildId, collectionId, batch, fetchFn)));
	const ticks = useSyncExternalStore(queue.subscribe, queue.getState);
	const key = pinsKey(guildId, collectionId);
	const [pins, setPins] = useState(() => loadPins(key, storage));
	const [joining, setJoining] = useState<Joining>({ state: 'idle' });
	const [category, setCategory] = useState('');
	const [missingOnly, setMissingOnly] = useState(false);
	const [itemSearch, setItemSearch] = useState('');
	const [edit, setEdit] = useState<MemberEdit | null>(null);
	const [editMessage, setEditMessage] = useState<EditMessage | null>(null);
	// Each step of a Take out unmounts the focused button, so focus is moved
	// on: to the question's Take out, back to the trigger on Cancel, and to
	// the bar while it's sent (its answer is read out in the live region).
	const editBarRef = useRef<HTMLElement>(null);
	const takeOutTriggerRef = useRef<HTMLButtonElement>(null);
	const takeOutConfirmRef = useRef<HTMLButtonElement>(null);
	const takeOutStep = useRef<MemberEdit['takeOut'] | null>(null);
	// The latest data, for a Save's answer arriving after it.
	const latest = useRef<ViewerPage | null>(null);

	useEffect(() => {
		const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
		return openLiveData<ViewerPage>(
			collectionUrl(guildId, collectionId),
			{
				isData: isViewerPage,
				onData: (next) => {
					latest.current = next;
					setData(next);
					queue.dataArrived();
					// A Save's changes are in this data, so the edit is over.
					setEdit((current) => (current?.saved ? null : current));
					// Joined: should they be taken out later, the button is there again.
					if (next.you !== null) setJoining({ state: 'idle' });
				},
				onStatus: setStatus,
			},
			deps,
		);
	}, [guildId, collectionId, fetchFn, EventSourceImpl, queue]);

	// Ticks waiting for their batch go at once when the page is hidden or closed.
	useEffect(() => {
		const flush = () => queue.flushNow();
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') flush();
		};
		document.addEventListener('visibilitychange', onVisibility);
		window.addEventListener('pagehide', flush);
		return () => {
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('pagehide', flush);
			flush();
		};
	}, [queue]);

	// Decoded once per data, not per render: a filter typed in shouldn't decode 3000 members again.
	const decoded = useMemo(() => {
		if (!data) return null;
		const itemCount = data.page.items.length;
		return {
			labels: data.page.members.map(memberLabel),
			usernames: data.page.members.map((member) => member.username),
			ticks: data.page.members.map((member) => decodeTicks(member.obtained, itemCount)),
		};
	}, [data]);

	// A moderator's edit (decision 0024), worked out afresh from each data:
	// the member followed by when they joined (null once they've left, or
	// once the viewer is no longer a moderator, whose data has no times), and
	// only the changes that still differ from what they have.
	const editView = useMemo(() => {
		if (!data || !decoded || !edit) return null;
		const { items } = data.page;
		const target = data.joinedAt ? followTarget(edit.target, data.joinedAt) : null;
		const base = target ? decoded.ticks[target.place]! : [];
		const editTicks = items.map((item, row) => edit.pending.get(item.id) ?? base[row] ?? false);
		const pendingRows = new Set(target ? items.map((_, row) => row).filter((row) => editTicks[row] !== base[row]) : []);
		return { target, base, editTicks, pendingRows };
	}, [data, decoded, edit]);

	useEffect(() => {
		const step = edit?.takeOut ?? null;
		const before = takeOutStep.current;
		takeOutStep.current = step;
		if (step === before) return;
		if (step === 'confirming') takeOutConfirmRef.current?.focus();
		else if (step === 'taking') editBarRef.current?.focus();
		else if (step === 'idle' && before === 'confirming') takeOutTriggerRef.current?.focus();
	}, [edit?.takeOut]);

	// Closing the page or going elsewhere would lose them (decision 0024).
	const unsaved = edit !== null && !edit.saved && (editView?.pendingRows.size ?? 0) > 0;
	// Another of /app's pages opens in place, with no unload to ask on.
	useLeaveGuard(unsaved);
	useEffect(() => {
		if (!unsaved) return;
		const warn = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	}, [unsaved]);

	// Over every member and item (3000 by 500 at most): again only when the
	// data or the viewer's own ticks change, not as a filter is typed in.
	const totals = useMemo(() => {
		if (!data || !decoded) return null;
		const { you } = data;
		const own = data.page.items.map(
			(item, row) => ticks.overlay.get(item.id) ?? (you !== null && decoded.ticks[you]![row]!),
		);
		const memberTicks = you === null ? decoded.ticks : decoded.ticks.map((list, index) => (index === you ? own : list));
		const counts = memberTicks.map((list) => list.filter(Boolean).length);
		return {
			own,
			counts,
			needs: data.page.items.map((_, row) => memberTicks.filter((list) => !list[row]).length),
			ranked: rankMembers(counts),
		};
	}, [data, decoded, ticks.overlay]);

	if (!data || !decoded || !totals) {
		const final = isFinal(status);
		return (
			<>
				<PageHeader title="Collection" />
				<p aria-live="polite">{final ? LIVE_TEXT[status] : 'Loading the collection…'}</p>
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

	const { you, page } = data;
	const { items, categories } = page;
	const { own, counts, needs, ranked } = totals;
	const pinning = !everyoneShown(page.members.length);
	const columns = gridColumns(decoded.labels, you, pins);
	const final = isFinal(status);
	const canTick = you !== null && !ticks.closed && !final;

	const moderator = data.canModerate && data.joinedAt !== undefined;
	const target = editView?.target ?? null;
	const editBase = editView?.base ?? [];
	const editTicks = editView?.editTicks ?? [];
	const pendingRows = editView?.pendingRows ?? new Set<number>();
	// No other member opens while a Save is under way either: its answer,
	// which waits on Discord, may come after the stream has brought the change.
	const locked = edit !== null && (edit.saving || edit.takeOut === 'taking' || (pendingRows.size > 0 && !edit.saved));
	const gridColumnsShown = target && !columns.includes(target.place) ? [...columns, target.place] : columns;

	const openEdit = (index: number) => {
		const joinedAt = data.joinedAt?.[index];
		if (joinedAt === undefined || locked) return;
		setEdit({
			target: { place: index, joinedAt },
			label: decoded.labels[index]!,
			pending: new Map(),
			saving: false,
			saved: false,
			takeOut: 'idle',
		});
		setEditMessage(null);
	};
	const editTick = (itemId: number, has: boolean) =>
		setEdit((current) => current && { ...current, pending: new Map(current.pending).set(itemId, has) });
	const discard = () => {
		setEdit(null);
		setEditMessage(null);
	};
	const save = async () => {
		if (!edit || !target) return;
		const label = edit.label;
		const batch = pendingBatch(items, editBase, edit.pending);
		setEdit({ ...edit, saving: true });
		setEditMessage(null);
		const answer = await saveMemberEntries(guildId, collectionId, target, batch, fetchFn);
		// Only the edit this Save was for: one discarded meanwhile stays gone.
		const same = (current: MemberEdit | null) => current?.target.joinedAt === edit.target.joinedAt;
		if (!answer.ok) {
			setEdit((current) => (same(current) ? { ...current!, saving: false } : current));
			setEditMessage({
				text: saveProblemText(answer.problem, label),
				ok: false,
				settings: needsSettings(answer.problem),
			});
			return;
		}
		setEditMessage({ text: savedText(answer.value, label), ok: true, settings: false });
		// The stream may have brought the change before this answer, which
		// waits on Discord for the notice; else its next data ends the edit.
		const now = latest.current;
		const followed = now?.joinedAt ? followTarget(target, now.joinedAt) : null;
		const has = followed ? decodeTicks(now!.page.members[followed.place]!.obtained, now!.page.items.length) : [];
		const arrived = pendingBatch(now?.page.items ?? [], has, edit.pending);
		const done = answer.value.changed === 0 || arrived.obtained.length + arrived.missing.length === 0;
		setEdit((current) => {
			if (!same(current)) return current;
			return done ? null : { ...current!, saving: false, saved: true };
		});
	};

	// Changes that no longer differ may linger in `pending`; a Take out drops them all anyway.
	const askTakeOut = (asking: boolean) =>
		setEdit(
			(current) =>
				current && {
					...current,
					...(asking && { pending: new Map<number, boolean>() }),
					takeOut: asking ? 'confirming' : 'idle',
				},
		);
	const takeOut = async () => {
		if (!edit || !target) return;
		const label = edit.label;
		setEdit({ ...edit, takeOut: 'taking' });
		setEditMessage(null);
		const answer = await takeOutMember(guildId, collectionId, target, fetchFn);
		const same = (current: MemberEdit | null) => current?.target.joinedAt === edit.target.joinedAt;
		if (!answer.ok) {
			setEdit((current) => (same(current) ? { ...current!, takeOut: 'idle' } : current));
			setEditMessage({
				text: saveProblemText(answer.problem, label, 'take-out'),
				ok: false,
				settings: needsSettings(answer.problem),
			});
			return;
		}
		// Their column goes with the stream's next data, if it hasn't already.
		setEdit((current) => (same(current) ? null : current));
		setEditMessage({ text: takenOutText(answer.value, label), ok: true, settings: false });
	};
	const obtainedNow = editBase.filter(Boolean).length;

	const confirmingTakeOut = edit?.takeOut === 'confirming' && !!target && data.canModerate && !final;
	// Above the grid, or alone for a collection with no items, whose members may still be taken out.
	const editSection = (
		<>
			{/* Outside the live region, so a tick doesn't read the bar out again: each box's label says it isn't saved. */}
			{edit && !edit.saved && (
				<Notice as="section" aria-label="Editing a member" ref={editBarRef} tabIndex={-1}>
					{!data.canModerate ? (
						<p>You're no longer a moderator here, so you can't save these changes.</p>
					) : edit.takeOut === 'taking' ? (
						<p>Taking {edit.label} out of the collection…</p>
					) : target ? (
						<p>
							Editing {edit.label}'s entries:{' '}
							{pendingRows.size === 0
								? 'tick or untick their items, then Save.'
								: `${pendingRows.size} change${pendingRows.size === 1 ? '' : 's'} not saved yet.`}{' '}
							Saving pings {edit.label} once in the server's notices channel.
						</p>
					) : (
						<p>{edit.label} has left the collection meanwhile, so these changes can't be saved.</p>
					)}
					{locked && !edit.saving && edit.takeOut !== 'taking' && (
						<Hint>Save or Discard these changes before editing someone else.</Hint>
					)}
					<ButtonRow>
						<Button
							type="button"
							disabled={
								!target ||
								pendingRows.size === 0 ||
								edit.saving ||
								edit.takeOut !== 'idle' ||
								!data.canModerate ||
								final
							}
							onClick={() => void save()}
						>
							{edit.saving ? 'Saving…' : 'Save'}
						</Button>
						<Button type="button" disabled={edit.saving || edit.takeOut === 'taking'} onClick={discard}>
							Discard
						</Button>
						{!confirmingTakeOut && (
							<Button
								type="button"
								ref={takeOutTriggerRef}
								disabled={
									!target ||
									pendingRows.size > 0 ||
									edit.saving ||
									edit.takeOut === 'taking' ||
									!data.canModerate ||
									final
								}
								onClick={() => askTakeOut(true)}
							>
								{edit.takeOut === 'taking' ? 'Taking out…' : 'Take out of this collection…'}
							</Button>
						)}
					</ButtonRow>
					{confirmingTakeOut && (
						<p id="take-out-question">
							Take {edit.label} out of {page.collection.name}, with their entries ({obtainedNow} item
							{obtainedNow === 1 ? '' : 's'} obtained)? This can't be undone. Unless they've left the server, they're
							told in the server's notices channel.{' '}
							<Button
								type="button"
								kind="danger"
								ref={takeOutConfirmRef}
								aria-describedby="take-out-question"
								onClick={() => void takeOut()}
							>
								Take out
							</Button>{' '}
							<Button type="button" onClick={() => askTakeOut(false)}>
								Cancel
							</Button>
						</p>
					)}
				</Notice>
			)}
			<FormOutcome
				outcome={
					editMessage && {
						kind: editMessage.ok ? 'saved' : 'problem',
						text: (
							<>
								{editMessage.text}
								{editMessage.settings && (
									<>
										{' '}
										<a href={settingsPath(guildId)}>Server settings</a>
									</>
								)}
							</>
						),
					}
				}
			/>
		</>
	);

	const togglePin = (index: number) => {
		const label = decoded.labels[index]!;
		const current = columns.map((column) => decoded.labels[column]!);
		const next = columns.includes(index) ? current.filter((pin) => pin !== label) : [...current, label];
		setPins(next);
		savePins(key, next, storage);
	};

	const join = async () => {
		setJoining({ state: 'joining' });
		const answer = await joinCollection(guildId, collectionId, fetchFn);
		// The page unlocks with the stream's next data, which has the member.
		setJoining(answer.ok ? { state: 'joined' } : { state: 'problem', problem: answer.problem });
	};

	const query = itemSearch.trim().toLocaleLowerCase();
	const rows = items
		.map((_, row) => row)
		.filter((row) => {
			const item = items[row]!;
			if (category && item.category !== category) return false;
			if (missingOnly && own[row]) return false;
			return !query || item.name.toLocaleLowerCase().includes(query);
		});

	return (
		<>
			<PageHeader title={page.collection.name}>
				{data.canAdmin && (
					<p>
						<a href={catalogPagePath(guildId, collectionId)}>Edit the catalog</a>
					</p>
				)}
			</PageHeader>
			<ConnectionStatus aria-live="polite" state={status === 'live' ? 'up' : 'down'}>
				{LIVE_TEXT[status]}
			</ConnectionStatus>
			{you === null && !final && (
				<Notice as="section" aria-live="polite">
					<p>You haven't joined this collection, so the page is read-only. Join it to tick the items you have.</p>
					{joining.state === 'joined' ? (
						<p>Joined. Your column unlocks in a moment.</p>
					) : (
						<Button type="button" disabled={joining.state === 'joining'} onClick={() => void join()}>
							{joining.state === 'joining' ? 'Joining…' : 'Join this collection'}
						</Button>
					)}
					{joining.state === 'problem' && <Notice kind="problem">{problemText(joining.problem)}</Notice>}
				</Notice>
			)}
			<MemberSummary
				labels={decoded.labels}
				usernames={decoded.usernames}
				counts={counts}
				ranked={ranked}
				itemCount={items.length}
				you={you}
				pinning={pinning}
				pinned={pinning ? columns : []}
				full={columns.length >= MAX_PINS}
				onTogglePin={togglePin}
				{...(moderator && {
					moderation: { edited: target?.place ?? null, locked, onEdit: openEdit },
				})}
			/>
			<PageSection headingId="items-heading" title={`Items (${items.length})`}>
				{items.length === 0 ? (
					<>
						<p>This collection has no items yet.</p>
						{editSection}
					</>
				) : (
					<>
						<Hint>
							{you === null ? '' : 'Tick what you have in your column; it saves by itself. '}
							{pinning
								? `Pin up to ${MAX_PINS} members from the list above to compare with them here.`
								: 'Every member has a column.'}
						</Hint>
						<div className="filters">
							<label>
								Category{' '}
								<select value={category} onChange={(event) => setCategory(event.target.value)}>
									<option value="">All</option>
									{categories.map((name) => (
										<option key={name} value={name}>
											{name}
										</option>
									))}
								</select>
							</label>
							<label>
								<input
									type="checkbox"
									checked={missingOnly}
									onChange={(event) => setMissingOnly(event.target.checked)}
								/>{' '}
								Only what I'm missing
							</label>
							<label>
								Find an item{' '}
								<input type="search" value={itemSearch} onChange={(event) => setItemSearch(event.target.value)} />
							</label>
						</div>
						<div aria-live="polite">{ticks.notice && <Notice kind="problem">{noticeText(ticks.notice)}</Notice>}</div>
						{editSection}
						{rows.length === 0 ? (
							<p>No item matches.</p>
						) : (
							<CollectionGrid
								items={items}
								categories={categories}
								rows={rows}
								columns={gridColumnsShown}
								labels={decoded.labels}
								ticks={decoded.ticks}
								own={own}
								needs={needs}
								canTick={canTick}
								onTick={(itemId, has) => queue.set(itemId, has)}
								{...(moderator && {
									moderation: {
										edited: target?.place ?? null,
										editTicks,
										pendingRows,
										canEdit: !edit?.saving && !edit?.saved && edit?.takeOut === 'idle' && !final,
										locked,
										onEdit: openEdit,
										onEditTick: editTick,
									},
								})}
							/>
						)}
					</>
				)}
			</PageSection>
		</>
	);
}
