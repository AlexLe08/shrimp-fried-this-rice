import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveStatusText, useLiveData } from '../src/useLiveData.ts';
import { FakeEventSource } from './fakeEventSource.ts';

interface Data {
	n: number;
}
const isData = (body: unknown): body is Data =>
	typeof body === 'object' && body !== null && typeof (body as Data).n === 'number';

const EventSourceImpl = FakeEventSource as unknown as typeof EventSource;
const fetchFn = vi.fn<typeof fetch>();
const stream = () => FakeEventSource.opened.at(-1)!;

beforeEach(() => {
	FakeEventSource.opened = [];
});
afterEach(cleanup);

describe('useLiveData', () => {
	it('opens the stream, then shows each data it brings, live', () => {
		const onData = vi.fn();
		const { result } = renderHook(() => useLiveData('/api/x', isData, { fetchFn, EventSourceImpl }, onData));
		expect(stream().url).toBe('/api/x/events');
		expect(result.current).toMatchObject({ data: null, status: 'connecting' });
		act(() => stream().send('page', { n: 1 }));
		expect(result.current).toMatchObject({ data: { n: 1 }, status: 'live' });
		expect(onData).toHaveBeenCalledWith({ n: 1 });
	});

	it("opens nothing while the url is null, then the url's stream once it's given", () => {
		const { rerender } = renderHook(({ url }) => useLiveData(url, isData, { fetchFn, EventSourceImpl }), {
			initialProps: { url: null as string | null },
		});
		expect(FakeEventSource.opened).toHaveLength(0);
		rerender({ url: '/api/y' });
		expect(stream().url).toBe('/api/y/events');
	});

	it('closes the stream when the url changes, and when it has gone', () => {
		const { rerender, unmount } = renderHook(({ url }) => useLiveData(url, isData, { fetchFn, EventSourceImpl }), {
			initialProps: { url: '/api/a' },
		});
		const first = stream();
		rerender({ url: '/api/b' });
		expect(first.readyState).toBe(FakeEventSource.CLOSED);
		unmount();
		expect(stream().readyState).toBe(FakeEventSource.CLOSED);
	});

	it("shows an action's answer, unless the stream brought newer data after it was sent", () => {
		const { result } = renderHook(() => useLiveData('/api/x', isData, { fetchFn, EventSourceImpl }));
		act(() => stream().send('page', { n: 1 }));
		const kept = result.current.since();
		act(() => kept({ n: 2 }));
		expect(result.current.data).toEqual({ n: 2 });
		const dropped = result.current.since();
		act(() => stream().send('page', { n: 3 }));
		act(() => dropped({ n: 4 }));
		expect(result.current.data).toEqual({ n: 3 });
	});

	it('runs the latest render’s onData without reopening the stream', () => {
		const first = vi.fn();
		const second = vi.fn();
		const { rerender } = renderHook(
			({ onData }) => useLiveData('/api/x', isData, { fetchFn, EventSourceImpl }, onData),
			{
				initialProps: { onData: first },
			},
		);
		rerender({ onData: second });
		expect(FakeEventSource.opened).toHaveLength(1);
		act(() => stream().send('page', { n: 1 }));
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledWith({ n: 1 });
	});
});

describe('liveStatusText', () => {
	it('words the shared states for a page and for a section', () => {
		expect(liveStatusText('page').polling).toBe(
			'Not live: the page reloads the data every 30 seconds while it tries to reconnect.',
		);
		expect(liveStatusText('section')['signed-out']).toBe(
			"You're signed out, so this section has stopped updating. Sign in on the dashboard, then open it again.",
		);
	});
});
