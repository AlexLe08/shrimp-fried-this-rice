import type { CollectionItem } from './collections.ts';
import { Button, Hint, TableScroll, VisuallyHidden } from './ui.tsx';

export interface GridProps {
	items: readonly CollectionItem[];
	categories: readonly string[];
	/** The items' places to show, after the filters, in the collection's order. */
	rows: readonly number[];
	/** Members' places with a column, beside the viewer's own. */
	columns: readonly number[];
	labels: readonly string[];
	/** Each member's ticks by item place. */
	ticks: readonly (readonly boolean[])[];
	/** The viewer's own ticks by item place, theirs not yet saved included. */
	own: readonly boolean[];
	/** How many members still need each item, by place. */
	needs: readonly number[];
	canTick: boolean;
	onTick(itemId: number, has: boolean): void;
	/** A moderator's edit of a member's column (decision 0024); absent for anyone else. */
	moderation?: GridModeration;
}

export interface GridModeration {
	/** The place of the member being edited, whose column is tickable; null when none is. */
	edited: number | null;
	/** Their ticks as edited, by item place: what they have, with the changes not saved yet. */
	editTicks: readonly boolean[];
	/** Item places changed and not saved yet. */
	pendingRows: ReadonlySet<number>;
	/** False while a Save or a Take out is under way or asked, or once the page has stopped updating. */
	canEdit: boolean;
	/** Another member has changes not saved, so no other column may be opened. */
	locked: boolean;
	onEdit(index: number): void;
	onEditTick(itemId: number, has: boolean): void;
}

/**
 * Items as rows under their category's heading, so a game's update adds rows
 * rather than widening the table; the viewer's own column first, then the
 * members they picked, then how many still need each item, the page's
 * `/collection needs`. The item names and the viewer's column stay in place
 * while the rest scrolls sideways (styles/pages.css).
 */
export function CollectionGrid({
	items,
	categories,
	rows,
	columns,
	labels,
	ticks,
	own,
	needs,
	canTick,
	onTick,
	moderation,
}: GridProps) {
	const span = columns.length + 3;
	return (
		<TableScroll>
			<table className="grid">
				<thead>
					<tr>
						<th scope="col" className="item-col">
							Item
						</th>
						<th scope="col" className="own-col">
							You
						</th>
						{columns.map((index) => (
							<th scope="col" key={index} className={index === moderation?.edited ? 'editing' : undefined}>
								{labels[index]}
								{moderation &&
									(index === moderation.edited ? (
										<Hint as="span"> (editing)</Hint>
									) : (
										<>
											{' '}
											<Button
												type="button"
												aria-label={`Edit ${labels[index]}'s entries`}
												disabled={moderation.locked}
												onClick={() => moderation.onEdit(index)}
											>
												Edit
											</Button>
										</>
									))}
							</th>
						))}
						<th scope="col">Still need it</th>
					</tr>
				</thead>
				{categories.map((category) => {
					const inCategory = rows.filter((row) => items[row]!.category === category);
					if (inCategory.length === 0) return null;
					return (
						<tbody key={category}>
							<tr>
								<th scope="colgroup" colSpan={span} className="category">
									{category}
								</th>
							</tr>
							{inCategory.map((row) => {
								const item = items[row]!;
								return (
									<tr key={item.id}>
										<th scope="row" className="item-col">
											{item.name}
										</th>
										<td className="own-col">
											<input
												type="checkbox"
												aria-label={`${item.name}: you have it`}
												checked={own[row]}
												disabled={!canTick}
												onChange={(event) => onTick(item.id, event.target.checked)}
											/>
										</td>
										{columns.map((index) =>
											moderation && index === moderation.edited ? (
												<td key={index} className={moderation.pendingRows.has(row) ? 'editing pending' : 'editing'}>
													<input
														type="checkbox"
														aria-label={`${item.name}: ${labels[index]} has it${moderation.pendingRows.has(row) ? ', not saved' : ''}`}
														checked={moderation.editTicks[row]}
														disabled={!moderation.canEdit}
														onChange={(event) => moderation.onEditTick(item.id, event.target.checked)}
													/>
												</td>
											) : (
												<td key={index}>
													{ticks[index]![row] ? (
														<span title={`${labels[index]} has it`}>✓</span>
													) : (
														<VisuallyHidden>missing</VisuallyHidden>
													)}
												</td>
											),
										)}
										<td>{needs[row]}</td>
									</tr>
								);
							})}
						</tbody>
					);
				})}
			</table>
		</TableScroll>
	);
}
