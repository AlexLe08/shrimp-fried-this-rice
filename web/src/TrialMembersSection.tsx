import { useEffect, useState } from 'react';
import { openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';
import { addedText, followUpText, trialMembersUrl, type TrialMembers } from './trialMembers.ts';
import { PageSection, TableScroll } from './ui.tsx';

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
 * the server's moderators. Kept live (decision 0020): one added with
 * `/recruit`, resolved, or followed up shows without a reload.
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
			{list && !final && <List list={list} />}
		</PageSection>
	);
}

function List({ list }: { list: TrialMembers }) {
	const { members, maxOpen, now } = list;
	if (members.length === 0) {
		return (
			<p>
				No open trial members. Add one with <code>/recruit add</code> in Discord.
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
