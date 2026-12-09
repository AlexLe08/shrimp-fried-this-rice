/**
 * Tells the dashboard's open streams that something they show changed
 * (decision 0020). An area names what changed by a topic of its own (a
 * collection's, say) after the write, whether a command or a page made it.
 *
 * Listeners must stay thin: they're called inside the write's call, so they
 * only note the change and read the database again later, on their own time.
 * Nothing is queued here, so a slow browser can't build up memory in the bot.
 */
type Listener = () => void;

const listeners = new Map<string, Set<Listener>>();

/** Calls `listener` after each change to `topic`, until the returned function is called. */
export function onChange(topic: string, listener: Listener): () => void {
	let set = listeners.get(topic);
	if (!set) {
		set = new Set();
		listeners.set(topic, set);
	}
	set.add(listener);
	return () => {
		const current = listeners.get(topic);
		if (!current) return;
		current.delete(listener);
		if (current.size === 0) listeners.delete(topic);
	};
}

// Counted whether anyone listens or not, so a read can tell whether it's
// still current. One number a topic ever changed, which for collections is
// at most one a collection.
const changes = new Map<string, number>();

/** How many times `topic` has changed since the bot started: a read made at the same count is current. */
export function changeCount(topic: string): number {
	return changes.get(topic) ?? 0;
}

/** Tells everyone listening to `topic`. A listener that throws is logged, never the write's problem. */
export function notifyChange(topic: string): void {
	changes.set(topic, changeCount(topic) + 1);
	const set = listeners.get(topic);
	if (!set) return;
	for (const listener of [...set]) {
		try {
			listener();
		} catch (error) {
			console.error(`Live updates: a listener to ${topic} failed:`, error);
		}
	}
}

/** Test-only: how many listeners `topic` has. Not used in application code. */
export function __listenerCountForTests(topic: string): number {
	return listeners.get(topic)?.size ?? 0;
}
