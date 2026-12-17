import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, ButtonRow, Notice, VisuallyHidden } from './ui.tsx';
import {
	MAX_CATEGORY_LENGTH,
	MAX_ITEM_NAME_LENGTH,
	addItem,
	editItem,
	itemProblemText,
	removeItems,
	type Catalog,
	type CatalogItem,
} from './catalog.ts';

type Notice = { kind: 'done'; text: string } | { kind: 'problem'; text: string };

/** A change's outcome, for the page: read the catalog again, or the session is over. */
export type ItemsChange = 'changed' | 'signed-out';

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/**
 * The Catalog page's items (B8f), as `/collectionadmin item`: added, edited
 * in place, and removed several at once after one confirmation, as an admin
 * may need to undo a bad import. Each change is answered at once; the page
 * then reads the catalog again (`onChange`), refused or not, as another
 * admin's change meanwhile is what a refusal often means.
 */
export function CatalogItems({
	guildId,
	collectionId,
	catalog,
	fetchFn,
	onChange,
}: {
	guildId: string;
	collectionId: number;
	catalog: Catalog;
	fetchFn?: typeof fetch;
	onChange: (change: ItemsChange) => void;
}) {
	const [notice, setNotice] = useState<Notice | null>(null);
	const [busy, setBusy] = useState(false);
	const [newItem, setNewItem] = useState({ name: '', category: '' });
	const [editing, setEditing] = useState<{ id: number; name: string; category: string } | null>(null);
	const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
	const [confirmingRemove, setConfirmingRemove] = useState(false);
	const categoriesId = useId();

	const { items } = catalog;
	// An item removed while it was being edited, by this admin's own Remove
	// or another's, is no longer edited: its form, and Cancel, went with it,
	// and every other Edit would stay disabled.
	const editingItem = editing && items.some((item) => item.id === editing.id) ? editing : null;

	// Each step of a removal unmounts the focused button, as Delete's does.
	const removeTriggerRef = useRef<HTMLButtonElement>(null);
	const removeConfirmRef = useRef<HTMLButtonElement>(null);
	const wasConfirming = useRef(false);
	useEffect(() => {
		if (confirmingRemove) removeConfirmRef.current?.focus();
		else if (wasConfirming.current) removeTriggerRef.current?.focus();
		wasConfirming.current = confirmingRemove;
	}, [confirmingRemove]);

	// Editing swaps a row's Edit for its form and back, unmounting what has
	// focus: the form's first box takes it, then the row's Edit again, or the
	// notice if the row has gone.
	const noticeRef = useRef<HTMLElement>(null);
	const editInputRef = useRef<HTMLInputElement>(null);
	const editButtons = useRef(new Map<number, HTMLButtonElement>());
	const editedBefore = useRef<number | null>(null);
	const editingId = editingItem?.id ?? null;
	useEffect(() => {
		const before = editedBefore.current;
		if (editingId !== null && editingId !== before) editInputRef.current?.focus();
		else if (editingId === null && before !== null) (editButtons.current.get(before) ?? noticeRef.current)?.focus();
		editedBefore.current = editingId;
	}, [editingId]);

	// After a Remove, the trigger is disabled or gone: the notice saying what
	// went takes focus. Declared after the confirmation's effect, so it wins.
	const focusNotice = useRef(false);
	useEffect(() => {
		if (notice && focusNotice.current) noticeRef.current?.focus();
		focusNotice.current = false;
	}, [notice]);

	// Every change ends so: the answer in words, then the page reads again.
	const settle = (problem: Parameters<typeof itemProblemText>[0] | null, done: string, name = '') => {
		setBusy(false);
		if (problem === 'signed-out') return onChange('signed-out');
		setNotice(problem ? { kind: 'problem', text: itemProblemText(problem, name) } : { kind: 'done', text: done });
		onChange('changed');
	};

	const add = async (event: FormEvent) => {
		event.preventDefault();
		if (busy || newItem.name.trim() === '') return;
		setBusy(true);
		setNotice(null);
		const sent = newItem;
		const answer = await addItem(guildId, collectionId, sent, fetchFn);
		// Only what was sent is cleared: a name typed meanwhile stays.
		if (answer.ok) setNewItem((now) => (now.name === sent.name ? { ...now, name: '' } : now));
		settle(
			answer.ok ? null : answer.problem,
			answer.ok ? `Added “${answer.value.name}” under ${answer.value.category}.` : '',
			newItem.name,
		);
	};

	const save = async (event: FormEvent, item: CatalogItem) => {
		event.preventDefault();
		if (!editing || busy) return;
		const name = editing.name.trim() === item.name ? undefined : editing.name;
		// An empty category is Other, as the bot stores it.
		const category = (editing.category.trim() || 'Other') === item.category ? undefined : editing.category;
		if (name === undefined && category === undefined) return setEditing(null);
		setBusy(true);
		setNotice(null);
		const answer = await editItem(
			guildId,
			collectionId,
			{ item: item.id, ...(name !== undefined && { name }), ...(category !== undefined && { category }) },
			fetchFn,
		);
		if (answer.ok) setEditing(null);
		settle(
			answer.ok ? null : answer.problem,
			answer.ok ? `Saved “${answer.value.name}” under ${answer.value.category}.` : '',
			editing.name,
		);
	};

	const remove = async () => {
		setBusy(true);
		setNotice(null);
		const answer = await removeItems(
			guildId,
			collectionId,
			chosen.map((item) => item.id),
			fetchFn,
		);
		setConfirmingRemove(false);
		if (answer.ok) {
			setSelected(new Set());
			focusNotice.current = true;
		}
		settle(answer.ok ? null : answer.problem, answer.ok ? `Removed ${plural(answer.value.removed, 'item')}.` : '');
	};

	const toggle = (id: number) =>
		setSelected((before) => {
			const after = new Set(before);
			if (!after.delete(id)) after.add(id);
			return after;
		});
	// Items removed meanwhile, by another admin or this one, aren't chosen
	// whatever the boxes ticked before.
	const chosen = items.filter((item) => selected.has(item.id));
	const allSelected = items.length > 0 && chosen.length === items.length;
	const entries = chosen.reduce((sum, item) => sum + item.obtained, 0);

	return (
		<>
			{notice && (
				<Notice
					as="section"
					kind={notice.kind === 'problem' ? 'problem' : undefined}
					aria-live="polite"
					ref={noticeRef}
					tabIndex={-1}
				>
					<p>{notice.text}</p>
				</Notice>
			)}
			<datalist id={categoriesId}>
				{catalog.categories.map((category) => (
					<option key={category} value={category} />
				))}
			</datalist>

			<h3>Add an item</h3>
			<form onSubmit={(event) => void add(event)}>
				<label>
					Item name{' '}
					<input
						value={newItem.name}
						maxLength={MAX_ITEM_NAME_LENGTH}
						onChange={(event) => setNewItem({ ...newItem, name: event.target.value })}
						required
					/>
				</label>{' '}
				<label>
					Category{' '}
					<input
						value={newItem.category}
						maxLength={MAX_CATEGORY_LENGTH}
						list={categoriesId}
						placeholder="Other"
						onChange={(event) => setNewItem({ ...newItem, category: event.target.value })}
					/>
				</label>
				<Button type="submit" disabled={busy || newItem.name.trim() === ''}>
					Add
				</Button>
			</form>

			{items.length === 0 ? (
				<p>No items yet.</p>
			) : (
				<>
					{!confirmingRemove && (
						<p>
							<Button
								type="button"
								disabled={busy || chosen.length === 0}
								onClick={() => setConfirmingRemove(true)}
								ref={removeTriggerRef}
							>
								{chosen.length === 0 ? 'Remove items…' : `Remove ${plural(chosen.length, 'item')}…`}
							</Button>
						</p>
					)}
					{confirmingRemove && (
						<Notice as="section" kind="problem">
							<p>
								Remove {plural(chosen.length, 'item')}, with the {entries} {entries === 1 ? 'entry' : 'entries'} members
								have for them? This can't be undone.
							</p>
							<ButtonRow>
								<Button
									type="button"
									kind="danger"
									disabled={busy}
									onClick={() => void remove()}
									ref={removeConfirmRef}
								>
									Remove
								</Button>
								<Button type="button" disabled={busy} onClick={() => setConfirmingRemove(false)}>
									Cancel
								</Button>
							</ButtonRow>
						</Notice>
					)}
					<table>
						<thead>
							<tr>
								<th scope="col">
									<input
										type="checkbox"
										aria-label="Select every item"
										checked={allSelected}
										disabled={busy || confirmingRemove}
										onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((item) => item.id)))}
									/>
								</th>
								<th scope="col">Item</th>
								<th scope="col">Category</th>
								<th scope="col">Members with it</th>
								<th scope="col">
									<VisuallyHidden>Edit</VisuallyHidden>
								</th>
							</tr>
						</thead>
						<tbody>
							{items.map((item) => (
								<tr key={item.id}>
									<td>
										<input
											type="checkbox"
											aria-label={`Select ${item.name}`}
											checked={selected.has(item.id)}
											disabled={busy || confirmingRemove}
											onChange={() => toggle(item.id)}
										/>
									</td>
									{editingItem?.id === item.id ? (
										<td colSpan={4}>
											<form onSubmit={(event) => void save(event, item)}>
												<label>
													New name{' '}
													<input
														ref={editInputRef}
														value={editingItem.name}
														maxLength={MAX_ITEM_NAME_LENGTH}
														onChange={(event) => setEditing({ ...editingItem, name: event.target.value })}
														required
													/>
												</label>{' '}
												<label>
													New category{' '}
													<input
														value={editingItem.category}
														maxLength={MAX_CATEGORY_LENGTH}
														list={categoriesId}
														placeholder="Other"
														onChange={(event) => setEditing({ ...editingItem, category: event.target.value })}
													/>
												</label>{' '}
												<ButtonRow>
													<Button type="submit" disabled={busy || editingItem.name.trim() === ''}>
														Save
													</Button>
													<Button type="button" disabled={busy} onClick={() => setEditing(null)}>
														Cancel
													</Button>
												</ButtonRow>
											</form>
										</td>
									) : (
										<>
											<th scope="row">{item.name}</th>
											<td>{item.category}</td>
											<td>{item.obtained}</td>
											<td>
												<Button
													type="button"
													aria-label={`Edit ${item.name}`}
													ref={(button) => {
														if (button) editButtons.current.set(item.id, button);
														else editButtons.current.delete(item.id);
													}}
													disabled={busy || editingItem !== null}
													onClick={() => setEditing({ id: item.id, name: item.name, category: item.category })}
												>
													Edit
												</Button>
											</td>
										</>
									)}
								</tr>
							))}
						</tbody>
					</table>
				</>
			)}
		</>
	);
}
