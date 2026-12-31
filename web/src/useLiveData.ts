import { useCallback, useEffect, useRef, useState } from 'react';
import { openLiveData, type LiveDataDeps, type LiveStatus } from './liveData.ts';

type SharedStatus = 'restarting' | 'reconnecting' | 'polling' | 'signed-out' | 'outdated';

/**
 * What a live page or section says of its stream, in the words every one
 * shares; each adds its own `connecting`, `live` and `not-found`, which name
 * what it shows and who may see it.
 */
export function liveStatusText(where: 'page' | 'section'): Record<SharedStatus, string> {
	const This = where === 'page' ? 'This page' : 'This section';
	const reloads = where === 'page' ? 'the page reloads the data' : 'the section reloads';
	return {
		restarting: `The bot is restarting. ${This} reconnects by itself.`,
		reconnecting: 'The live connection dropped. Reconnecting…',
		polling: `Not live: ${reloads} every 30 seconds while it tries to reconnect.`,
		'signed-out': `You're signed out, so ${This.toLowerCase()} has stopped updating. Sign in on the dashboard, then open it again.`,
		outdated: `${This} can't show what the bot sent, so it has stopped updating. The dashboard may have been updated: reload the page, in a minute if it shows this again.`,
	};
}

/**
 * A page's data kept live from `url`'s stream (decision 0020), opened while
 * `url` isn't null and again when it or a dep changes. `setData` puts in
 * data from elsewhere (a first load, an action's answer). `since()`, called
 * as an action is sent, gives the function that shows its answer, unless
 * the stream has brought newer data meanwhile (another admin's change, or
 * the bot pausing something). `onData` runs with each data the stream
 * brings, for what the page sets from it besides.
 */
export function useLiveData<T>(
	url: string | null,
	isData: (body: unknown) => body is T,
	{
		fetchFn,
		EventSourceImpl,
	}: { fetchFn?: typeof fetch | undefined; EventSourceImpl?: typeof EventSource | undefined },
	onData?: (data: T) => void,
) {
	const [data, setData] = useState<T | null>(null);
	const [status, setStatus] = useState<LiveStatus>('connecting');
	// Data the stream has brought, counted, for `since`.
	const streamed = useRef(0);
	// The latest render's, read when data arrives, so the stream needn't reopen for them.
	const latest = useRef({ isData, onData });
	useEffect(() => {
		latest.current = { isData, onData };
	});

	useEffect(() => {
		if (url === null) return;
		const deps: LiveDataDeps = { ...(fetchFn && { fetchFn }), ...(EventSourceImpl && { EventSourceImpl }) };
		return openLiveData<T>(
			url,
			{
				isData: (body): body is T => latest.current.isData(body),
				onData: (next) => {
					streamed.current++;
					setData(next);
					latest.current.onData?.(next);
				},
				onStatus: setStatus,
			},
			deps,
		);
	}, [url, fetchFn, EventSourceImpl]);

	const since = useCallback(() => {
		const before = streamed.current;
		return (answer: T) => {
			if (streamed.current === before) setData(answer);
		};
	}, []);
	return { data, status, setData, since };
}
