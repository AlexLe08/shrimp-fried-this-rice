import { useEffect, useState } from 'react';
import { collectionPagePath, loadCollections, type CollectionSummary, type CollectionsProblem } from './collections.ts';
import { problemText } from './problemText.ts';

type Loaded =
	| { state: 'loading' }
	| { state: 'problem'; problem: CollectionsProblem }
	| { state: 'ready'; collections: CollectionSummary[] };

// One function for every render: it's among the loading effect's dependencies.
const replaceLocation = (path: string) => window.location.replace(path);

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/**
 * A server's collections, at /app/servers/<id>/collections, where /servers
 * links it; with only one, the page goes straight to it.
 */
export function CollectionsListPage({
	guildId,
	fetchFn,
	navigate = replaceLocation,
}: {
	guildId: string;
	fetchFn?: typeof fetch;
	navigate?: (path: string) => void;
}) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let stale = false;
		void loadCollections(guildId, fetchFn).then((answer) => {
			if (stale) return;
			if (!answer.ok) return setLoaded({ state: 'problem', problem: answer.problem });
			const [only, ...others] = answer.value;
			// Replacing this page in the history, so Back doesn't land here and come straight back.
			if (only && others.length === 0) return navigate(collectionPagePath(guildId, only.id));
			setLoaded({ state: 'ready', collections: answer.value });
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, navigate, attempt]);

	if (loaded.state === 'loading') return <p>Loading the collections…</p>;

	if (loaded.state === 'problem') {
		const final = loaded.problem === 'signed-out' || loaded.problem === 'not-found';
		return (
			<section aria-live="polite" className="notice notice-problem">
				<p>{problemText(loaded.problem)}</p>
				{final ? (
					<p>
						<a href="/servers">Go to your servers</a>
					</p>
				) : (
					<button
						type="button"
						onClick={() => {
							setLoaded({ state: 'loading' });
							setAttempt((count) => count + 1);
						}}
					>
						Try again
					</button>
				)}
			</section>
		);
	}

	if (loaded.collections.length === 0) {
		return <p>This server has no collections yet. A moderator creates one with /collectionadmin in Discord.</p>;
	}

	return (
		<ul>
			{loaded.collections.map((collection) => (
				<li key={collection.id}>
					<a href={collectionPagePath(guildId, collection.id)}>{collection.name}</a> ({plural(collection.items, 'item')}
					, {plural(collection.members, 'member')})
				</li>
			))}
		</ul>
	);
}
