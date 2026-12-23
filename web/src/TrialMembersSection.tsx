import { useEffect, useState, type FormEvent } from 'react';
import { openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';
import { fromNowText } from './reminders.ts';
import {
	addedText,
	addTrialMember,
	dateText,
	followUpText,
	trialMembersUrl,
	type AddProblem,
	type TrialMembers,
} from './trialMembers.ts';
import { Button, Field, FormOutcome, PageSection, TableScroll } from './ui.tsx';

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
};

/**
 * The open trial members on the FFXIV page, what `/recruit list` shows, for
 * the server's moderators, and a form that adds one as `/recruit add` does.
 * Kept live (decision 0020): one added with `/recruit`, resolved, or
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

	useEffect(() => {
		const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
		return openLiveData<TrialMembers>(trialMembersUrl(guildId), { onData: setList, onStatus: setStatus }, deps);
	}, [guildId, fetchFn, EventSourceImpl]);

	// What's shown stays up while the stream reconnects; a final state replaces it.
	const final = status === 'signed-out' || status === 'not-found';
	return (
		<PageSection collapsible headingId="trial-members-heading" title="Trial members">
			<p aria-live="polite">{LIVE_TEXT[status] ?? ''}</p>
			{list && !final && (
				<>
					<List list={list} />
					<AddForm guildId={guildId} list={list} onList={setList} fetchFn={fetchFn} />
				</>
			)}
		</PageSection>
	);
}

function List({ list }: { list: TrialMembers }) {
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
				{members.length} of {maxOpen} open, the soonest follow-up first. Change them with <code>/recruit</code> in
				Discord.
			</p>
			<TableScroll>
				<table>
					<thead>
						<tr>
							<th scope="col">Name</th>
							<th scope="col">Follow-up</th>
							<th scope="col">Added</th>
							<th scope="col">Note</th>
						</tr>
					</thead>
					<tbody>
						{members.map((member) => (
							<tr key={member.id}>
								<th scope="row">{member.name}</th>
								<td>{followUpText(member, now)}</td>
								<td>{addedText(member)}</td>
								<td>{member.note}</td>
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
			return `This server has the most open trial members it may have, ${maxOpen}. Resolve or remove some with /recruit first.`;
		case 'name-taken':
			return 'A trial member of that name is already on the list. /recruit edit changes their entry.';
		case 'invalid':
			return "The bot didn't take that name, note or number of days. Check them, then try again.";
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "The bot couldn't add them: this is for the server's moderators and admins, and Discord may not have answered. Try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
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
			{full && <p>The list is full, {maxOpen} open. Resolve or remove some with /recruit to add more.</p>}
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
