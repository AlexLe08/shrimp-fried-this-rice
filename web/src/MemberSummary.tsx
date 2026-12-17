import { useState } from 'react';
import { Button, PageSection, TableScroll } from './ui.tsx';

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
	/** For a moderator (decision 0024): Edit on each other member's row. */
	moderation?: {
		/** The member being edited, if any. */
		edited: number | null;
		/** Another member has changes not saved, so no other may be opened. */
		locked: boolean;
		onEdit(index: number): void;
	};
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
	moderation,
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
		<PageSection headingId="summary-heading" title={`Members (${ranked.length})`}>
			{ranked.length === 0 ? (
				<p>No one has joined yet.</p>
			) : (
				<>
					<label>
						Find a member <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
					</label>
					<TableScroll>
						<table className="summary">
							<thead>
								<tr>
									<th scope="col">Member</th>
									{showUsernames && <th scope="col">Username</th>}
									<th scope="col">Items</th>
									<th scope="col">Share</th>
									{pinning && <th scope="col">Grid</th>}
									{moderation && <th scope="col">Entries</th>}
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
															<Button
																type="button"
																aria-label={`Copy ${label}'s username`}
																onClick={() => copy(index, username)}
															>
																{copied === index ? 'Copied' : 'Copy'}
															</Button>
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
														<Button
															type="button"
															aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${label}`}
															aria-pressed={isPinned}
															disabled={!isPinned && full}
															onClick={() => onTogglePin(index)}
														>
															{isPinned ? 'Unpin' : 'Pin'}
														</Button>
													)}
												</td>
											)}
											{moderation && (
												<td>
													{index === you ? (
														''
													) : index === moderation.edited ? (
														'Editing'
													) : (
														<Button
															type="button"
															aria-label={`Edit ${label}'s entries`}
															disabled={moderation.locked}
															onClick={() => moderation.onEdit(index)}
														>
															Edit
														</Button>
													)}
												</td>
											)}
										</tr>
									);
								})}
							</tbody>
						</table>
					</TableScroll>
					{query && matching.length === 0 && <p>No member matches.</p>}
					{more > 0 && (
						<Button type="button" onClick={() => setRows((count) => count + SUMMARY_ROWS)}>
							Show {more} more
						</Button>
					)}
				</>
			)}
		</PageSection>
	);
}
