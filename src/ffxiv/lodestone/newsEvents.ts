import type { Category, Locale, NewsItem } from './source.ts';

/**
 * Tells listeners each Lodestone post the poller delivered, after its
 * delivery is recorded (decision 0030). Nothing listens yet: a
 * `lodestone_posted` automation trigger may later, without the poller
 * changing.
 *
 * Synchronous, like core/liveUpdates.ts, and called inside the poller's
 * check: a listener only notes the post (starting automation runs, say) and
 * does any sending in its own check, so shutdown's wait for the scheduler
 * covers the poller's sends and nothing else.
 */
export interface NewsPosted {
	guildId: string;
	channelId: string;
	messageId: string;
	locale: Locale;
	category: Category;
	item: NewsItem;
}

type Listener = (posted: NewsPosted) => void;

const listeners = new Set<Listener>();

/** Calls `listener` after each delivered post, until the returned function is called. */
export function onNewsPosted(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Tells every listener. One that throws is logged, never the poller's problem. */
export function notifyNewsPosted(posted: NewsPosted): void {
	for (const listener of [...listeners]) {
		try {
			listener(posted);
		} catch (error) {
			console.error('Lodestone: a news listener failed:', error);
		}
	}
}
