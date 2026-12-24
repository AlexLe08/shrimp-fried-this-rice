import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isFinal, openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';
import { fromNowText } from './reminders.ts';
import {
	isTrialMembers,
	addedText,
	addTrialMember,
	dateText,
	followUpText,
	trialMembersUrl,
	problemText,
	type AddProblem,
	type TrialMember,
	type TrialMembers,
} from './trialMembers.ts';
import { TrialMemberActions } from './TrialMemberActions.tsx';
import { Button, Field, FormOutcome, PageSection, TableScroll, VisuallyHidden } from './ui.tsx';

// Only the stream's states that say something a viewer can act on; `live` says nothing.
const LIVE_TEXT: Partial<Record<LiveStatus, string>> = {
	connecting: 'Loading the trial members…',
	restarting: 'The bot is restarting. This section reconnects by itself.',
	reconnecting: 'The live connection dropped. Reconnecting…',
	polling: 'Not live: the section reloads every 30 seconds while it tries to reconnect.',
	'signed-out':
		"You're signed out, so this section has stopped updating. Sign in on the dashboard, then open it again.",
	'not-found':
		"The bot couldn't show the trial members: they're for the server's moderators and admins. Try again in a minute.",
	outdated:
		"This section can't show what the bot sent, so it has stopped updating. The dashboard may have been updated: reload the page, in a minute if it shows this again.",
};

/**
 * The open trial members on the FFXIV page, what `/recruit list` shows, for
 * the server's moderators; a row's actions, as `/recruit edit`, `snooze`,
 * `resolve` and `remove` do; and a form that adds one as `/recruit add`
 * does. Kept live (decision 0020): one added with `/recruit`, resolved, or
 * followed up shows without a reload.
 */
export function TrialMembersSection({
	guildId,
	fetchFn,
	EventSourceImpl,
}: {
	guildId: string;
	fetchFn?: typeof fetch | undefined;
	EventSourceImpl?: typeof EventSource | undefined;
}) {
	const [list, setList] = useState<TrialMembers | null>(null);
	const [status, setStatus] = useState<LiveStatus>('connecting');
	// The one whose actions are open, by id, with their name then for once they're off the list.
	const [managing, setManaging] = useState<{ id: number; name: string } | null>(null);
	// A resolve or remove's outcome, once the panel has gone, in a region that stays mounted.
	const [said, setSaid] = useState('');
	const saidRef = useRef<HTMLParagraphElement>(null);
	const manageRefs = useRef(new Map<number, HTMLButtonElement>());
	// Where focus goes once the panel has gone: their Manage button, or what's said once they're off the list.
	const focusAfter = useRef<number | 'said' | null>(null);

	useEffect(() => {
		if (managing) return;
		const after = focusAfter.current;
		focusAfter.current = null;
		if (typeof after === 'number') manageRefs.current.get(after)?.focus();
		else if (after === 'said') saidRef.current?.focus();
	}, [managing]);

	useEffect(() => {
		const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
		return openLiveData<TrialMembers>(
			trialMembersUrl(guildId),
			{ isData: isTrialMembers, onData: setList, onStatus: setStatus },
			deps,
		);
	}, [guildId, fetchFn, EventSourceImpl]);

	// What's shown stays up while the stream reconnects; a final state replaces it.
	const final = isFinal(status);
	return (
		<PageSection collapsible headingId="trial-members-heading" title="Trial members">
			<p aria-live="polite">{LIVE_TEXT[status] ?? ''}</p>
			<p aria-live="polite" ref={saidRef} tabIndex={-1}>
				{said}
			</p>
			{list && !final && (
				<>
					<List
						list={list}
						managing={managing?.id ?? null}
						buttonRef={(id, button) => {
							if (button) manageRefs.current.set(id, button);
							else manageRefs.current.delete(id);
						}}
						onManage={(member) => {
							setSaid('');
							setManaging({ id: member.id, name: member.name });
						}}
					/>
					{managing && (
						<TrialMemberActions
							key={managing.id}
							guildId={guildId}
							list={list}
							member={list.members.find((member) => member.id === managing.id)}
							name={managing.name}
							onList={setList}
							onClosed={(text) => {
								setSaid(text);
								focusAfter.current = 'said';
								setManaging(null);
							}}
							onClose={() => {
								const onList = list.members.some((member) => member.id === managing.id);
								if (!onList) setSaid(`${managing.name} is no longer on the list.`);
								focusAfter.current = onList ? managing.id : 'said';
								setManaging(null);
							}}
							fetchFn={fetchFn}
						/>
					)}
					<AddForm guildId={guildId} list={list} onList={setList} fetchFn={fetchFn} />
				</>
			)}
		</PageSection>
	);
}

function List({
	list,
	managing,
	buttonRef,
	onManage,
}: {
	list: TrialMembers;
	managing: number | null;
	buttonRef: (id: number, button: HTMLButtonElement | null) => void;
	onManage: (member: TrialMember) => void;
}) {
	const { members, maxOpen, now } = list;
	if (members.length === 0) {
		return (
			<p>
				No open trial members. Add one below, or with <code>/recruit add</code> in Discord.
			</p>
		);
	}
	return (
		<>
			<p>
				{members.length} of {maxOpen} open, the soonest follow-up first. Manage one to edit, snooze, resolve or remove
				them, here or with <code>/recruit</code> in Discord.
			</p>
			<TableScroll>
				<table>
					<thead>
						<tr>
							<th scope="col">Name</th>
							<th scope="col">Follow-up</th>
							<th scope="col">Added</th>
							<th scope="col">Note</th>
							<th scope="col">
								<VisuallyHidden>Actions</VisuallyHidden>
							</th>
						</tr>
					</thead>
					<tbody>
						{members.map((member) => (
							<tr key={member.id}>
								<th scope="row">{member.name}</th>
								<td>{followUpText(member, now)}</td>
								<td>{addedText(member)}</td>
								<td>{member.note}</td>
								<td>
									<Button
										type="button"
										ref={(button) => buttonRef(member.id, button)}
										aria-expanded={managing === member.id}
										onClick={() => onManage(member)}
									>
										Manage <VisuallyHidden>{member.name}</VisuallyHidden>
									</Button>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</TableScroll>
		</>
	);
}

function addProblemText(problem: AddProblem, maxOpen: number): string {
	switch (problem) {
		case 'full':
			return `This server has the most open trial members it may have, ${maxOpen}. Resolve or remove some first.`;
		case 'name-taken':
			return 'A trial member of that name is already on the list. Manage their row to change their entry.';
		case 'not-found':
			return "The bot couldn't add them: this is for the server's moderators and admins, and Discord may not have answered. Try again in a minute.";
		default:
			return problemText(problem);
	}
}

// The form's values as typed; days '' for the server's.
const EMPTY = { name: '', note: '', days: '' };

/** `/recruit add` on the page: the bot checks its rules again, and the list it answers with shows the one added. */
function AddForm({
	guildId,
	list,
	onList,
	fetchFn,
}: {
	guildId: string;
	list: TrialMembers;
	onList: (list: TrialMembers) => void;
	fetchFn?: typeof fetch | undefined;
}) {
	const [form, setForm] = useState(EMPTY);
	const [adding, setAdding] = useState(false);
	const [outcome, setOutcome] = useState<{ kind: 'saved' | 'problem'; text: string } | null>(null);
	const { followUpDays, minDays, maxDays, maxNameLength, maxNoteLength, maxOpen } = list;

	const full = list.members.length >= maxOpen;
	const days = form.days === '' ? null : Number(form.days);
	const daysValid = days === null || (Number.isInteger(days) && days >= minDays && days <= maxDays);

	const edit = (next: Partial<typeof EMPTY>) => {
		setForm({ ...form, ...next });
		setOutcome(null);
	};

	const onSubmit = async (event: FormEvent) => {
		event.preventDefault();
		setAdding(true);
		setOutcome(null);
		const answer = await addTrialMember(guildId, { name: form.name, note: form.note, days }, fetchFn);
		if (answer.ok) {
			const { added, ...now } = answer.value;
			onList(now);
			setForm(EMPTY);
			setOutcome({
				kind: 'saved',
				text: `Added ${added.name}. Their follow-up is ${fromNowText(added.dueAt, now.now)}, on ${dateText(added.dueAt)}.`,
			});
		} else {
			setOutcome({ kind: 'problem', text: addProblemText(answer.problem, maxOpen) });
		}
		setAdding(false);
	};

	return (
		<form onSubmit={(event) => void onSubmit(event)} aria-labelledby="add-trial-member-heading">
			<h3 id="add-trial-member-heading">Add a trial member</h3>
			{full && <p>The list is full, {maxOpen} open. Resolve or remove some to add more.</p>}
			<label>
				Name{' '}
				<input
					type="text"
					required
					maxLength={maxNameLength}
					autoComplete="off"
					value={form.name}
					onChange={(event) => edit({ name: event.target.value })}
				/>
			</label>
			<Field hint="Optional, such as who invited them.">
				<label>
					Note{' '}
					<input
						type="text"
						maxLength={maxNoteLength}
						autoComplete="off"
						value={form.note}
						onChange={(event) => edit({ note: event.target.value })}
					/>
				</label>
			</Field>
			<Field
				hint={`Leave empty for the server's ${followUpDays}, set under Trial member follow-ups. ${minDays} to ${maxDays}.`}
			>
				<label>
					Days until the follow-up{' '}
					<input
						type="number"
						min={minDays}
						max={maxDays}
						step={1}
						placeholder={String(followUpDays)}
						value={form.days}
						onChange={(event) => edit({ days: event.target.value })}
					/>
				</label>
			</Field>
			<Button type="submit" disabled={adding || full || form.name.trim() === '' || !daysValid}>
				{adding ? 'Adding…' : 'Add trial member'}
			</Button>
			<FormOutcome outcome={outcome} />
		</form>
	);
}
