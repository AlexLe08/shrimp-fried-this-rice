import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';

type Loading = { state: 'loading' };
const LOADING: Loading = { state: 'loading' };

/**
 * A page's data from the bot, loaded when it opens and again when `deps`
 * change. An answer to an earlier load (the page closed, or opened for
 * another server meanwhile) is dropped, so it can't replace a later one.
 * `retry` is Try again: shown as loading, then loaded once more. `replace`
 * puts in what a save answered. `onLoad` runs with each answer kept, for
 * what the page sets from it besides (a form's first values).
 */
export function useBotLoad<L>(load: () => Promise<L>, deps: DependencyList, onLoad?: (loaded: L) => void) {
	const [loaded, setLoaded] = useState<L | Loading>(LOADING);
	// Bumped by Try again, to load once more.
	const [attempt, setAttempt] = useState(0);
	// The latest render's, read when an answer arrives, so the load needn't
	// list them: what it depends on is `deps`.
	const latest = useRef({ load, onLoad });
	useEffect(() => {
		latest.current = { load, onLoad };
	});

	useEffect(() => {
		let stale = false;
		void latest.current.load().then((answer) => {
			if (stale) return;
			setLoaded(answer);
			latest.current.onLoad?.(answer);
		});
		return () => {
			stale = true;
		};
		// The caller's deps, which exhaustive-deps checks at each call (its additionalHooks).
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [...deps, attempt]);

	const retry = useCallback(() => {
		setLoaded(LOADING);
		setAttempt((count) => count + 1);
	}, []);
	const replace = useCallback((next: L) => setLoaded(next), []);
	return { loaded, retry, replace };
}
