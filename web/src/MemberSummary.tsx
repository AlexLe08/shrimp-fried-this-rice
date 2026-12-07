import { useState } from 'react';

// Rows at a time, the most complete first, until "Show more" or a search:
// the owner's call (2026-12-06), for a server of up to 3000 members.
export const SUMMARY_ROWS = 100;

export interface SummaryProps {
	labels: readonly string[];
	/** Only for a viewer who may see them (decision 0021); else all undefined. */
	usernames: readonly (string | undefined)[];
	counts: readonly number[];
	/** Places, most complete first. */
	ranked: readonly number[];
	itemCount: number;
	you: number | null;
	/** Whether the grid's columns are pinned (past MAX_PINS members), rather than everyone's. */
	pinning: boolean;
	/** Places pinned to the grid. */
	pinned: readonly number[];
	/** No more may be pinned. */
	full: boolean;
	onTogglePin(index: number): void;
}

/** A row per member with their count and share, most complete first, and pins for the grid. */
export function MemberSummary({
	labels,
	usernames,
	counts,
	ranked,
	itemCount,
	you,
	pinning,
	pinned,
	full,
	onTogglePin,
}: SummaryProps) {
	const [search, setSearch] = useState('');
	const [rows, setRows] = useState(SUMMARY_ROWS);
	const [copied, setCopied] = useState<number | null>(null);

	const showUsernames = usernames.some((username) => username !== undefined);
	const query = search.trim().toLocaleLowerCase();
	const matching = query
		? ranked.filter(
				(index) =>
					labels[index]!.toLocaleLowerCase().includes(query) ||
					(usernames[index]?.toLocaleLowerCase().includes(query) ?? false),
			)
		: ranked;
	const shown = query ? matching : matching.slice(0, rows);
	const more = Math.min(SUMMARY_ROWS, matching.length - shown.length);

	const copy = (index: number, username: string) => {
		void navigator.clipboard?.writeText(username).then(
			() => setCopied(index),
			() => {},
		);
	};

	return (
		<section aria-labelledby="summary-heading">
			<h2 id="summary-heading">Members ({ranked.length})</h2>
			{ranked.length === 0 ? (
				<p>No one has joined yet.</p>
			) : (
				<>
					<label>
						Find a member <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
					</label>
					<div className="table-scroll">
						<table className="summary">
							<thead>
								<tr>
									<th scope="col">Member</th>
									{showUsernames && <th scope="col">Username</th>}
									<th scope="col">Items</th>
									<th scope="col">Share</th>
									{pinning && <th scope="col">Grid</th>}
								</tr>
							</thead>
							<tbody>
								{shown.map((index) => {
									const label = labels[index]!;
									const username = usernames[index];
									const isPinned = pinned.includes(index);
									const count = counts[index]!;
									return (
										<tr key={index}>
											<th scope="row">
												{label}
												{index === you && ' (you)'}
											</th>
											{showUsernames && (
												<td>
													{username !== undefined && (
														<>
															{username}{' '}
															<button
																type="button"
																aria-label={`Copy ${label}'s username`}
																onClick={() => copy(index, username)}
															>
																{copied === index ? 'Copied' : 'Copy'}
															</button>
														</>
													)}
												</td>
											)}
											<td>
												{count} / {itemCount}
											</td>
											<td>{itemCount === 0 ? '–' : `${Math.round((count * 100) / itemCount)}%`}</td>
											{pinning && (
												<td>
													{index === you ? (
														'Your column'
													) : (
														<button
															type="button"
															aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${label}`}
															aria-pressed={isPinned}
															disabled={!isPinned && full}
															onClick={() => onTogglePin(index)}
														>
															{isPinned ? 'Unpin' : 'Pin'}
														</button>
													)}
												</td>
											)}
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
					{query && matching.length === 0 && <p>No member matches.</p>}
					{more > 0 && (
						<button type="button" onClick={() => setRows((count) => count + SUMMARY_ROWS)}>
							Show {more} more
						</button>
					)}
				</>
			)}
		</section>
	);
}
