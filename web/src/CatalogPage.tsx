import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, ButtonRow, LoadProblem, Notice, PageHeader, PageSection } from './ui.tsx';
import {
	MAX_COLLECTION_NAME_LENGTH,
	catalogProblemText,
	deleteCollection,
	loadCatalog,
	renameCollection,
	type Catalog,
	type CatalogProblem,
} from './catalog.ts';
import { CatalogCsv } from './CatalogCsv.tsx';
import { CatalogItems } from './CatalogItems.tsx';
import { navigate as navigateTo } from './navigation.ts';
import { collectionPagePath } from './collections.ts';

type Loaded =
	{ state: 'loading' } | { state: 'problem'; problem: CatalogProblem } | { state: 'ready'; catalog: Catalog };

type Notice = { kind: 'done'; text: string } | { kind: 'problem'; text: string };

// One function for every render, as the list page's.
const replaceLocation = (path: string) => void navigateTo(path, { replace: true });

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/**
 * A collection's catalog for the server's admins (B8e): its name, renamed or
 * deleted here, and its items, added, edited and removed (B8f). It reads
 * the catalog again after each of its own changes, refused or not, rather
 * than live: another admin's change meanwhile shows up as a refusal and that
 * read. A read after a change that fails keeps the page, as the change itself
 * is answered; only the collection being gone (or the right) ends it.
 */
export function CatalogPage({
	guildId,
	collectionId,
	fetchFn,
	navigate = replaceLocation,
}: {
	guildId: string;
	collectionId: number;
	fetchFn?: typeof fetch;
	navigate?: (path: string) => void;
}) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	// Bumped by "Try again", and after a change, to load once more.
	const [attempt, setAttempt] = useState(0);
	const [name, setName] = useState('');
	const [busy, setBusy] = useState(false);
	const [confirmingDelete, setConfirmingDelete] = useState(false);
	const [notice, setNotice] = useState<Notice | null>(null);

	// Each step of a delete unmounts the focused button, so focus is moved
	// to what replaces it, as CollectionPage does for a Take out.
	const deleteTriggerRef = useRef<HTMLButtonElement>(null);
	const deleteConfirmRef = useRef<HTMLButtonElement>(null);
	const wasConfirming = useRef(false);
	useEffect(() => {
		if (confirmingDelete) deleteConfirmRef.current?.focus();
		else if (wasConfirming.current) deleteTriggerRef.current?.focus();
		wasConfirming.current = confirmingDelete;
	}, [confirmingDelete]);

	// The latest read after a change wins over an earlier one still under way.
	const rereads = useRef(0);
	const reread = async () => {
		const mine = ++rereads.current;
		const answer = await loadCatalog(guildId, collectionId, fetchFn);
		if (mine !== rereads.current) return;
		if (answer.ok) {
			setLoaded({ state: 'ready', catalog: answer.value });
			setName(answer.value.collection.name);
		} else if (answer.problem === 'not-found' || answer.problem === 'signed-out') {
			setLoaded({ state: 'problem', problem: answer.problem });
		}
	};

	useEffect(() => {
		let stale = false;
		void loadCatalog(guildId, collectionId, fetchFn).then((answer) => {
			if (stale) return;
			if (!answer.ok) return setLoaded({ state: 'problem', problem: answer.problem });
			setLoaded({ state: 'ready', catalog: answer.value });
			setName(answer.value.collection.name);
		});
		return () => {
			stale = true;
		};
	}, [guildId, collectionId, fetchFn, attempt]);

	if (loaded.state === 'loading') {
		return (
			<>
				<PageHeader title="Catalog" />
				<p>Loading the catalog…</p>
			</>
		);
	}

	if (loaded.state === 'problem') {
		const final = loaded.problem === 'signed-out' || loaded.problem === 'not-found';
		return (
			<>
				<PageHeader title="Catalog" />
				<LoadProblem
					text={catalogProblemText(loaded.problem)}
					way={
						final
							? { href: `/app/servers/${guildId}/collections`, label: 'Go to the collections' }
							: {
									retry: () => {
										setLoaded({ state: 'loading' });
										setAttempt((count) => count + 1);
									},
								}
					}
				/>
			</>
		);
	}

	const { catalog } = loaded;
	const current = catalog.collection.name;
	const unchanged = name.trim() === current || name.trim() === '';

	const rename = async (event: FormEvent) => {
		event.preventDefault();
		if (unchanged || busy) return;
		setBusy(true);
		setNotice(null);
		const answer = await renameCollection(guildId, collectionId, name, fetchFn);
		setBusy(false);
		if (!answer.ok) {
			// Gone, or the right lost: the page's problem view says so, with the way out.
			if (answer.problem === 'not-found' || answer.problem === 'signed-out') {
				setLoaded({ state: 'problem', problem: answer.problem });
				return;
			}
			setNotice({ kind: 'problem', text: catalogProblemText(answer.problem, name) });
			void reread();
			return;
		}
		// Shown at once: the rename stands whatever the read after it answers.
		setLoaded({
			state: 'ready',
			catalog: { ...catalog, collection: { ...catalog.collection, name: answer.value.name } },
		});
		setName(answer.value.name);
		setNotice({ kind: 'done', text: `Renamed to “${answer.value.name}”.` });
		void reread();
	};

	// The items' and the spreadsheet's own notices say what happened, so the
	// page's own (a rename's) is cleared rather than left beside them.
	const itemsChanged = (change: 'changed' | 'signed-out') => {
		setNotice(null);
		if (change === 'signed-out') setLoaded({ state: 'problem', problem: 'signed-out' });
		else void reread();
	};

	const remove = async () => {
		setBusy(true);
		setNotice(null);
		const answer = await deleteCollection(guildId, collectionId, fetchFn);
		if (!answer.ok) {
			setBusy(false);
			setConfirmingDelete(false);
			setNotice({ kind: 'problem', text: catalogProblemText(answer.problem) });
			return;
		}
		// Deleted now or already: either way there's nothing left here. Still
		// busy, so nothing is sent again while the browser leaves.
		navigate(`/app/servers/${guildId}/collections`);
	};

	return (
		<>
			<PageHeader title={`${current}: catalog`}>
				<p>
					<a href={collectionPagePath(guildId, collectionId)}>Open the collection</a>
				</p>
			</PageHeader>
			{notice && (
				<Notice as="section" kind={notice.kind === 'problem' ? 'problem' : undefined} aria-live="polite">
					<p>{notice.text}</p>
				</Notice>
			)}

			<PageSection headingId="catalog-name-heading" title="Name">
				<form onSubmit={(event) => void rename(event)}>
					<label>
						Name{' '}
						<input
							value={name}
							maxLength={MAX_COLLECTION_NAME_LENGTH}
							onChange={(event) => setName(event.target.value)}
							required
						/>
					</label>
					<Button type="submit" disabled={unchanged || busy}>
						Rename
					</Button>
				</form>
			</PageSection>

			<PageSection headingId="catalog-items-heading" title="Items">
				<CatalogItems
					guildId={guildId}
					collectionId={collectionId}
					catalog={catalog}
					{...(fetchFn && { fetchFn })}
					onChange={itemsChanged}
				/>
			</PageSection>

			<PageSection headingId="catalog-spreadsheet-heading" title="Spreadsheet">
				<CatalogCsv
					guildId={guildId}
					collectionId={collectionId}
					{...(fetchFn && { fetchFn })}
					onChange={itemsChanged}
				/>
			</PageSection>

			<PageSection headingId="catalog-delete-heading" title="Delete">
				{confirmingDelete ? (
					<Notice as="section" kind="problem">
						<p>
							Delete “{current}” with its {plural(catalog.items.length, 'item')} and the entries of its{' '}
							{plural(catalog.members, 'member')}? This can't be undone.
						</p>
						<ButtonRow>
							<Button type="button" kind="danger" disabled={busy} onClick={() => void remove()} ref={deleteConfirmRef}>
								Delete
							</Button>
							<Button type="button" disabled={busy} onClick={() => setConfirmingDelete(false)}>
								Cancel
							</Button>
						</ButtonRow>
					</Notice>
				) : (
					<Button type="button" disabled={busy} onClick={() => setConfirmingDelete(true)} ref={deleteTriggerRef}>
						Delete this collection…
					</Button>
				)}
			</PageSection>
		</>
	);
}
