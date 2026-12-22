import type { MemberName } from '../../core/memberNames.ts';
import { MAX_OPEN_RECRUITS_PER_GUILD, type Recruit } from './storage.ts';

/** One open trial member, as the FFXIV page lists it. */
export interface TrialMemberEntry {
	id: number;
	name: string;
	note: string;
	/** Who added them, by their name in the server now; null if Discord hasn't named them yet, or they've left. */
	addedBy: string | null;
	/** Discord said the member who added them isn't in the server. */
	addedByLeft: boolean;
	addedAt: number;
	dueAt: number;
	/** The follow-up was posted and nobody has resolved or snoozed them since. */
	followedUp: boolean;
}

/** `GET /api/servers/<id>/ffxiv/trial-members`: what `/recruit list` shows, soonest follow-up first. */
export interface TrialMembersPage {
	members: TrialMemberEntry[];
	maxOpen: number;
	/** The bot's clock, so the page words "overdue" and "in 3 days" from it, not the browser's. */
	now: number;
}

export function trialMembersPage(
	recruits: readonly Recruit[],
	memberOf: (userId: string) => MemberName | null | undefined,
	now: number,
): TrialMembersPage {
	return {
		members: recruits.map((recruit) => {
			const adder = memberOf(recruit.added_by);
			return {
				id: recruit.id,
				name: recruit.name,
				note: recruit.note,
				addedBy: adder?.displayName ?? null,
				addedByLeft: adder === null,
				addedAt: recruit.added_at,
				dueAt: recruit.due_at,
				followedUp: recruit.status === 'reminded',
			};
		}),
		maxOpen: MAX_OPEN_RECRUITS_PER_GUILD,
		now,
	};
}
