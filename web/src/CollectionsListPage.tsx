import { useEffect, useState, type FormEvent } from 'react';
import { Button, LoadProblem, Notice, PageSection } from './ui.tsx';
import { MAX_COLLECTION_NAME_LENGTH, catalogPagePath, catalogProblemText, createCollection } from './catalog.ts';
import { navigate as navigateTo } from './navigation.ts';
import { collectionPagePath, loadCollections, type CollectionList, type CollectionsProblem } from './collections.ts';
import { problemText } from './problemText.ts';
import { HOME_PATH } from './routes.ts';

type Loaded =
	{ state: 'loading' } | { state: 'problem'; problem: CollectionsProblem } | ({ state: 'ready' } & CollectionList);

// One function for every render: it's among the loading effect's dependencies.
const replaceLocation = (path: string) => void navigateTo(path, { replace: true });
const assignLocation = (path: string) => void navigateTo(path);

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/**
 * A server's collections, at /app/servers/<id>/collections, where the server list
 * links it; with only one, the page goes straight to it, except for an admin,
 * who creates collections here (B8e).
 */
export function CollectionsListPage({
	guildId,
	fetchFn,
	navigate = replaceLocation,
	open = assignLocation,
}: {
	guildId: string;
	fetchFn?: typeof fetch;
	navigate?: (path: string) => void;
	/** Opens a new collection's Catalog page, keeping this one in the history. */
	open?: (path: string) => void;
}) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [name, setName] = useState('');
	const [creating, setCreating] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let stale = false;
		void loadCollections(guildId, fetchFn).then((answer) => {
			if (stale) return;
			if (!answer.ok) return setLoaded({ state: 'problem', problem: answer.problem });
			const [only, ...others] = answer.value.collections;
			// Replacing this page in the history, so Back doesn't land here and come straight back.
			if (only && others.length === 0 && !answer.value.canAdmin) {
				return navigate(collectionPagePath(guildId, only.id));
			}
			setLoaded({ state: 'ready', ...answer.value });
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, navigate, attempt]);

	if (loaded.state === 'loading') return <p>Loading the collections…</p>;

	if (loaded.state === 'problem') {
		const final = loaded.problem === 'signed-out' || loaded.problem === 'not-found';
		return (
			<LoadProblem
				text={problemText(loaded.problem)}
				way={
					final
						? { href: HOME_PATH, label: 'Go to your servers' }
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

	const create = async (event: FormEvent) => {
		event.preventDefault();
		if (creating || name.trim() === '') return;
		setCreating(true);
		setProblem(null);
		const answer = await createCollection(guildId, name, fetchFn);
		if (!answer.ok) {
			setCreating(false);
			// There's no collection yet to have gone: the right is what's missing.
			return setProblem(
				answer.problem === 'not-found'
					? "Not found. Creating collections is for the server's admins. If that's you, Discord may not have answered: try again in a minute."
					: catalogProblemText(answer.problem, name),
			);
		}
		// Its Catalog page, to rename it or see its items; Back returns here.
		// Still creating, so nothing is sent again while the browser leaves.
		open(catalogPagePath(guildId, answer.value.id));
	};

	return (
		<>
			{loaded.collections.length === 0 ? (
				<p>
					This server has no collections yet.{' '}
					{loaded.canAdmin ? 'Create one below.' : 'An admin creates one with /collectionadmin in Discord.'}
				</p>
			) : (
				<ul>
					{loaded.collections.map((collection) => (
						<li key={collection.id}>
							<a href={collectionPagePath(guildId, collection.id)}>{collection.name}</a> (
							{plural(collection.items, 'item')}, {plural(collection.members, 'member')})
						</li>
					))}
				</ul>
			)}
			{loaded.canAdmin && (
				<PageSection headingId="new-collection-heading" title="New collection">
					{problem && (
						<Notice as="section" kind="problem" aria-live="polite">
							<p>{problem}</p>
						</Notice>
					)}
					<form onSubmit={(event) => void create(event)}>
						<label>
							Name{' '}
							<input
								value={name}
								maxLength={MAX_COLLECTION_NAME_LENGTH}
								onChange={(event) => setName(event.target.value)}
								required
							/>
						</label>
						<Button type="submit" disabled={creating || name.trim() === ''}>
							Create
						</Button>
					</form>
				</PageSection>
			)}
		</>
	);
}
