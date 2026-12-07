import type { CollectionItem } from './collections.ts';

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
}

/**
 * Items as rows under their category's heading, so a game's update adds rows
 * rather than widening the table; the viewer's own column first, then the
 * members they picked, then how many still need each item, the page's
 * `/collection needs`. The item names and the viewer's column stay in place
 * while the rest scrolls sideways (app.css).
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
}: GridProps) {
	const span = columns.length + 3;
	return (
		<div className="table-scroll">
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
							<th scope="col" key={index}>
								{labels[index]}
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
										{columns.map((index) => (
											<td key={index}>
												{ticks[index]![row] ? (
													<span title={`${labels[index]} has it`}>✓</span>
												) : (
													<span className="visually-hidden">missing</span>
												)}
											</td>
										))}
										<td>{needs[row]}</td>
									</tr>
								);
							})}
						</tbody>
					);
				})}
			</table>
		</div>
	);
}
