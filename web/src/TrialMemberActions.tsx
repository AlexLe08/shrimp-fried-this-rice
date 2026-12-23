import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fromNowText } from './reminders.ts';
import {
	dateText,
	editTrialMember,
	problemText,
	removeTrialMember,
	resolveTrialMember,
	snoozeTrialMember,
	type Changed,
	type RowAnswer,
	type RowProblem,
	type TrialMember,
	type TrialMembers,
} from './trialMembers.ts';
import { Button, ButtonRow, Field, FormOutcome, Notice } from './ui.tsx';

type Outcome = { kind: 'saved' | 'problem'; text: string };

function rowProblemText(problem: RowProblem, name: string): string {
	switch (problem) {
		case 'gone':
			return `${name} is no longer on the list: someone resolved or removed them meanwhile.`;
		case 'name-taken':
			return 'Another trial member on the list has that name.';
		case 'not-found':
			return "The bot couldn't change them: this is for the server's moderators and admins, and Discord may not have answered. Try again in a minute.";
		default:
			return problemText(problem);
	}
}

/** When the follow-up now comes, from the bot's clock in its answer. */
function dueText(changed: Changed): string {
	const { dueAt } = changed.changed;
	return dueAt <= changed.now
		? 'Their follow-up is due now.'
		: `Their follow-up is ${fromNowText(dueAt, changed.now)}, on ${dateText(dueAt)}.`;
}

/**
 * One trial member's actions, what `/recruit edit`, `snooze`, `resolve` and
 * `remove` do, by the entry's id. Each answer brings the list, so the table
 * shows the change even while the stream reconnects. `onClosed` tells the
 * section they're off the list, resolved or removed, with what to say.
 */
export function TrialMemberActions({
	guildId,
	list,
	member,
	name,
	onList,
	onClosed,
	onClose,
	fetchFn,
}: {
	guildId: string;
	list: TrialMembers;
	/** As the list has them now; undefined once they're off it. */
	member: TrialMember | undefined;
	/** Their name when the panel opened, for while they're off the list. */
	name: string;
	onList: (list: TrialMembers) => void;
	onClosed: (said: string) => void;
	onClose: () => void;
	fetchFn?: typeof fetch | undefined;
}) {
	const headingRef = useRef<HTMLHeadingElement>(null);
	const askRemoveRef = useRef<HTMLButtonElement>(null);
	const confirmRemoveRef = useRef<HTMLButtonElement>(null);
	const wasConfirming = useRef(false);
	const [busy, setBusy] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [outcome, setOutcome] = useState<Outcome | null>(null);
	// What the form started from: only fields typed over are sent, so a change
	// made elsewhere while the panel is open isn't put back. Typed values stay
	// as typed while the stream brings such changes.
	const [start, setStart] = useState({ name: member?.name ?? name, note: member?.note ?? '' });
	const [edit, setEdit] = useState({ ...start, days: '' });
	const [snoozeDays, setSnoozeDays] = useState('');
	const { minDays, maxDays, maxNameLength, maxNoteLength } = list;

	useEffect(() => headingRef.current?.focus(), []);
	// The question replaces its button, so focus moves to it, and back on Cancel.
	useEffect(() => {
		if (confirming) confirmRemoveRef.current?.focus();
		else if (wasConfirming.current) askRemoveRef.current?.focus();
		wasConfirming.current = confirming;
	}, [confirming]);

	const inRange = (text: string) => {
		const days = Number(text);
		return text !== '' && Number.isInteger(days) && days >= minDays && days <= maxDays;
	};
	const editDaysValid = edit.days === '' || inRange(edit.days);
	const changes = {
		...(edit.name.trim() !== start.name.trim() && { name: edit.name }),
		...(edit.note.trim() !== start.note.trim() && { note: edit.note }),
		...(edit.days !== '' && { days: Number(edit.days) }),
	};
	const editable = edit.name.trim() !== '' && editDaysValid && Object.keys(changes).length > 0;

	// One request at a time; the answer's list replaces the table's.
	const send = async (request: Promise<RowAnswer>, done: (changed: Changed) => void) => {
		setBusy(true);
		setOutcome(null);
		const answer = await request;
		setBusy(false);
		if (!answer.ok) {
			setConfirming(false);
			setOutcome({ kind: 'problem', text: rowProblemText(answer.problem, name) });
			return;
		}
		const { changed, ...now } = answer.value;
		onList(now);
		done({ ...now, changed });
	};

	const onEdit = (event: FormEvent) => {
		event.preventDefault();
		if (!member) return;
		void send(editTrialMember(guildId, member.id, changes, fetchFn), (changed) => {
			const saved = { name: changed.changed.name, note: changes.note?.trim() ?? edit.note };
			setStart(saved);
			setEdit({ ...saved, days: '' });
			setOutcome({
				kind: 'saved',
				text: `Saved ${changed.changed.name}'s entry.${changes.days === undefined ? '' : ` ${dueText(changed)}`}`,
			});
		});
	};

	const onSnooze = (event: FormEvent) => {
		event.preventDefault();
		if (!member) return;
		void send(snoozeTrialMember(guildId, member.id, Number(snoozeDays), fetchFn), (changed) => {
			setSnoozeDays('');
			setOutcome({ kind: 'saved', text: `Snoozed ${changed.changed.name}. ${dueText(changed)}` });
		});
	};

	const onResolve = (outcome: 'promoted' | 'left') => {
		if (!member) return;
		void send(resolveTrialMember(guildId, member.id, outcome, fetchFn), (changed) =>
			onClosed(
				`${changed.changed.name} ${outcome === 'promoted' ? 'was promoted' : 'left the FC'}; they're off the list.`,
			),
		);
	};

	const onRemove = () => {
		if (!member) return;
		void send(removeTrialMember(guildId, member.id, fetchFn), (changed) =>
			onClosed(`Removed ${changed.changed.name}.`),
		);
	};

	return (
		<section aria-labelledby="trial-member-actions-heading">
			<h3 id="trial-member-actions-heading" ref={headingRef} tabIndex={-1}>
				{name}
			</h3>
			{!member ? (
				<p>{name} is no longer on the list: someone resolved or removed them.</p>
			) : (
				<>
					<form onSubmit={onEdit} aria-labelledby="edit-trial-member-heading">
						<h4 id="edit-trial-member-heading">Edit</h4>
						<label>
							Name{' '}
							<input
								type="text"
								required
								maxLength={maxNameLength}
								autoComplete="off"
								value={edit.name}
								onChange={(event) => setEdit({ ...edit, name: event.target.value })}
							/>
						</label>
						<label>
							Note{' '}
							<input
								type="text"
								maxLength={maxNoteLength}
								autoComplete="off"
								value={edit.note}
								onChange={(event) => setEdit({ ...edit, note: event.target.value })}
							/>
						</label>
						<Field
							hint={`Counted from when they were added, ${dateText(member.addedAt)}. Leave empty to keep the follow-up's date. ${minDays} to ${maxDays}.`}
						>
							<label>
								Days after they were added{' '}
								<input
									type="number"
									min={minDays}
									max={maxDays}
									step={1}
									value={edit.days}
									onChange={(event) => setEdit({ ...edit, days: event.target.value })}
								/>
							</label>
						</Field>
						<Button type="submit" disabled={busy || !editable}>
							Save changes
						</Button>
					</form>
					<form onSubmit={onSnooze} aria-labelledby="snooze-trial-member-heading">
						<h4 id="snooze-trial-member-heading">Snooze</h4>
						<Field hint={`Counted from now. ${minDays} to ${maxDays}.`}>
							<label>
								Follow up again in, days{' '}
								<input
									type="number"
									required
									min={minDays}
									max={maxDays}
									step={1}
									value={snoozeDays}
									onChange={(event) => setSnoozeDays(event.target.value)}
								/>
							</label>
						</Field>
						<Button type="submit" disabled={busy || !inRange(snoozeDays)}>
							Snooze
						</Button>
					</form>
					<h4>Resolve or remove</h4>
					<ButtonRow>
						<Button type="button" onClick={() => onResolve('promoted')} disabled={busy || confirming}>
							Promoted to full member
						</Button>
						<Button type="button" onClick={() => onResolve('left')} disabled={busy || confirming}>
							Left the FC
						</Button>
						{!confirming && (
							<Button type="button" ref={askRemoveRef} onClick={() => setConfirming(true)} disabled={busy}>
								Remove…
							</Button>
						)}
					</ButtonRow>
					{confirming && (
						<Notice as="section" aria-live="polite">
							<p>
								Remove {member.name}? Their entry is deleted. For one who was promoted or left, resolve them instead.
							</p>
							<ButtonRow>
								<Button type="button" kind="danger" ref={confirmRemoveRef} onClick={onRemove} disabled={busy}>
									Remove
								</Button>
								<Button type="button" onClick={() => setConfirming(false)} disabled={busy}>
									Cancel
								</Button>
							</ButtonRow>
						</Notice>
					)}
				</>
			)}
			<FormOutcome outcome={outcome} />
			<Button type="button" onClick={onClose} disabled={busy}>
				Close
			</Button>
		</section>
	);
}
