import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { CollectionGrid } from './CollectionGrid.tsx';
import { MemberSummary } from './MemberSummary.tsx';
import {
	collectionUrl,
	decodeTicks,
	joinCollection,
	memberLabel,
	sendTicks,
	type CollectionsProblem,
	type ViewerPage,
} from './collections.ts';
import { MAX_PINS, everyoneShown, gridColumns, loadPins, pinsKey, rankMembers, savePins } from './columns.ts';
import { openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';
import { problemText } from './problemText.ts';
import { TickQueue, type TickNotice } from './ticks.ts';

const LIVE_TEXT: Record<LiveStatus, string> = {
	connecting: 'Connecting…',
	live: 'Live: changes show here as they happen.',
	restarting: 'The bot is restarting. This page reconnects by itself.',
	reconnecting: 'The live connection dropped. Reconnecting…',
	polling: 'Not live: the page reloads the data every 30 seconds while it tries to reconnect.',
	'signed-out': "You're signed out, so this page has stopped updating. Sign in on the dashboard, then open it again.",
	'not-found':
		"This collection isn't there any more, or you're no longer a member of its server. The page has stopped updating.",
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

	useEffect(() => {
		const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
		return openLiveData<ViewerPage>(
			collectionUrl(guildId, collectionId),
			{
				onData: (next) => {
					setData(next);
					queue.dataArrived();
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
		const final = status === 'signed-out' || status === 'not-found';
		return (
			<>
				<h1>Collection</h1>
				<p aria-live="polite">{final ? LIVE_TEXT[status] : 'Loading the collection…'}</p>
				{final && (
					<p>
						<a href="/servers">Go to your servers</a>
					</p>
				)}
			</>
		);
	}

	const { you, page } = data;
	const { items, categories } = page;
	const { own, counts, needs, ranked } = totals;
	const pinning = !everyoneShown(page.members.length);
	const columns = gridColumns(decoded.labels, you, pins);
	const final = status === 'signed-out' || status === 'not-found';
	const canTick = you !== null && !ticks.closed && !final;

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
			<h1>{page.collection.name}</h1>
			<p aria-live="polite" className={`status status-${status === 'live' ? 'up' : 'down'}`}>
				{LIVE_TEXT[status]}
			</p>
			{you === null && !final && (
				<section aria-live="polite" className="notice">
					<p>You haven't joined this collection, so the page is read-only. Join it to tick the items you have.</p>
					{joining.state === 'joined' ? (
						<p>Joined. Your column unlocks in a moment.</p>
					) : (
						<button type="button" disabled={joining.state === 'joining'} onClick={() => void join()}>
							{joining.state === 'joining' ? 'Joining…' : 'Join this collection'}
						</button>
					)}
					{joining.state === 'problem' && <p className="notice notice-problem">{problemText(joining.problem)}</p>}
				</section>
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
			/>
			<section aria-labelledby="items-heading">
				<h2 id="items-heading">Items ({items.length})</h2>
				{items.length === 0 ? (
					<p>This collection has no items yet.</p>
				) : (
					<>
						<p className="hint">
							{you === null ? '' : 'Tick what you have in your column; it saves by itself. '}
							{pinning
								? `Pin up to ${MAX_PINS} members from the list above to compare with them here.`
								: 'Every member has a column.'}
						</p>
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
						<div aria-live="polite">
							{ticks.notice && <p className="notice notice-problem">{noticeText(ticks.notice)}</p>}
						</div>
						{rows.length === 0 ? (
							<p>No item matches.</p>
						) : (
							<CollectionGrid
								items={items}
								categories={categories}
								rows={rows}
								columns={columns}
								labels={decoded.labels}
								ticks={decoded.ticks}
								own={own}
								needs={needs}
								canTick={canTick}
								onTick={(itemId, has) => queue.set(itemId, has)}
							/>
						)}
					</>
				)}
			</section>
		</>
	);
}
