import type { CollectionsProblem } from './collections.ts';

/** A collections page's problem in words. */
export function problemText(problem: CollectionsProblem): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. This is for members of a server the bot is in. If that's you, Discord may not have answered: try again in a minute.";
		case 'timed-out':
			return "You're in timeout in this server, so you can't change your collection until it ends.";
		case 'not-joined':
			return "You're not in this collection: a moderator may have taken you out. Join it again to tick your items.";
		case 'too-many-requests':
		case 'unreachable':
		case 'failed':
			return requestProblemText(problem);
	}
}

/** A request that failed in a way every page words the same. */
export function requestProblemText(problem: 'too-many-requests' | 'unreachable' | 'failed'): string {
	switch (problem) {
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}
