import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	LEAVE_QUESTION,
	__resetNavigationForTests,
	inAppTarget,
	navigate,
	useLeaveGuard,
	useLocationPath,
} from '../src/navigation.ts';

const GUILD = '123456789012345678';

/** A click on a link with these attributes, as the browser would send it, with the mouse buttons and keys given. */
function clickOn(attributes: Record<string, string>, init: MouseEventInit = {}, inside = false): MouseEvent {
	const link = document.createElement('a');
	for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value);
	let target: Element = link;
	if (inside) {
		target = document.createElement('span');
		link.append(target);
	}
	document.body.append(link);
	const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
	Object.defineProperty(event, 'target', { value: target });
	return event;
}

beforeEach(() => {
	window.history.replaceState(null, '', `/app/servers/${GUILD}/reminders`);
	vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
	cleanup();
	document.body.replaceChildren();
	__resetNavigationForTests();
	vi.unstubAllGlobals();
});

describe('inAppTarget', () => {
	it("opens a plain click on a link to one of /app's pages in place, its query and hash kept", () => {
		expect(inAppTarget(clickOn({ href: `/app/servers/${GUILD}/settings` }))).toBe(`/app/servers/${GUILD}/settings`);
		expect(inAppTarget(clickOn({ href: '/app/' }))).toBe('/app/');
		expect(inAppTarget(clickOn({ href: '/app/servers/1?x=1#top' }))).toBe('/app/servers/1?x=1#top');
	});

	it('finds the link around what was clicked', () => {
		expect(inAppTarget(clickOn({ href: '/app/' }, {}, true))).toBe('/app/');
	});

	it.each<[string, Record<string, string>, MouseEventInit]>([
		['the Ctrl key (a new tab)', { href: '/app/' }, { ctrlKey: true }],
		['the Cmd key (a new tab)', { href: '/app/' }, { metaKey: true }],
		['the Shift key (a new window)', { href: '/app/' }, { shiftKey: true }],
		['the Alt key (a download)', { href: '/app/' }, { altKey: true }],
		['the middle button', { href: '/app/' }, { button: 1 }],
		['a target', { href: '/app/', target: '_blank' }, {}],
		['a download', { href: '/app/', download: '' }, {}],
		['a bot path (/login)', { href: '/login' }, {}],
		['a path only starting like /app', { href: '/application' }, {}],
		['another site', { href: 'https://example.com/app/' }, {}],
		['a jump within the page', { href: '#members' }, {}],
	])('leaves a click with %s to the browser', (_case, attributes, init) => {
		expect(inAppTarget(clickOn(attributes, init))).toBeNull();
	});

	it('leaves a click something else handled', () => {
		const event = clickOn({ href: '/app/' });
		event.preventDefault();

		expect(inAppTarget(event)).toBeNull();
	});

	it('leaves a click on something not in a link', () => {
		const event = new MouseEvent('click', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'target', { value: document.body });

		expect(inAppTarget(event)).toBeNull();
	});
});

describe('navigate and useLocationPath', () => {
	it('moves the address, adding to the history, and tells the app, at the top of the new page', () => {
		const { result } = renderHook(() => useLocationPath());
		const before = window.history.length;

		act(() => {
			navigate(`/app/servers/${GUILD}/settings`);
		});

		expect(result.current).toBe(`/app/servers/${GUILD}/settings`);
		expect(window.location.pathname).toBe(`/app/servers/${GUILD}/settings`);
		expect(window.history.length).toBe(before + 1);
		expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
	});

	it('replaces the page in the history when asked, as a redirect does', () => {
		const { result } = renderHook(() => useLocationPath());
		const before = window.history.length;

		act(() => {
			navigate(`/app/servers/${GUILD}/collections/7`, { replace: true });
		});

		expect(result.current).toBe(`/app/servers/${GUILD}/collections/7`);
		expect(window.history.length).toBe(before);
	});

	it('follows Back and Forward', () => {
		const { result } = renderHook(() => useLocationPath());

		act(() => {
			window.history.pushState(null, '', `/app/servers/${GUILD}/ffxiv`);
			window.dispatchEvent(new PopStateEvent('popstate'));
		});

		expect(result.current).toBe(`/app/servers/${GUILD}/ffxiv`);
	});
});

describe('useLeaveGuard', () => {
	it('asks before moving while active, and stays if the member says so', () => {
		const confirm = vi.fn(() => false);
		vi.stubGlobal('confirm', confirm);
		const { result } = renderHook(() => {
			useLeaveGuard(true);
			return useLocationPath();
		});

		let moved = true;
		act(() => {
			moved = navigate(`/app/servers/${GUILD}/settings`);
		});

		expect(moved).toBe(false);
		expect(confirm).toHaveBeenCalledWith(LEAVE_QUESTION);
		expect(result.current).toBe(`/app/servers/${GUILD}/reminders`);
		expect(window.location.pathname).toBe(`/app/servers/${GUILD}/reminders`);
	});

	it('moves if the member chooses to leave', () => {
		vi.stubGlobal(
			'confirm',
			vi.fn(() => true),
		);
		const { result } = renderHook(() => {
			useLeaveGuard(true);
			return useLocationPath();
		});

		act(() => {
			navigate(`/app/servers/${GUILD}/settings`);
		});

		expect(result.current).toBe(`/app/servers/${GUILD}/settings`);
	});

	it('puts the page back when Back is pressed and the member stays', () => {
		vi.stubGlobal(
			'confirm',
			vi.fn(() => false),
		);
		const { result } = renderHook(() => {
			useLeaveGuard(true);
			return useLocationPath();
		});

		act(() => {
			// The browser has already moved the address when popstate arrives.
			window.history.replaceState(null, '', `/app/servers/${GUILD}/ffxiv`);
			window.dispatchEvent(new PopStateEvent('popstate'));
		});

		expect(window.location.pathname).toBe(`/app/servers/${GUILD}/reminders`);
		expect(result.current).toBe(`/app/servers/${GUILD}/reminders`);
	});

	it("doesn't ask, or add to the history, for the page already open", () => {
		const confirm = vi.fn(() => false);
		vi.stubGlobal('confirm', confirm);
		renderHook(() => useLeaveGuard(true));
		const before = window.history.length;

		expect(navigate(`/app/servers/${GUILD}/reminders`)).toBe(true);
		expect(confirm).not.toHaveBeenCalled();
		expect(window.history.length).toBe(before);
	});

	it("doesn't ask for a jump within the page", () => {
		const confirm = vi.fn(() => false);
		vi.stubGlobal('confirm', confirm);
		renderHook(() => {
			useLeaveGuard(true);
			return useLocationPath();
		});

		act(() => {
			window.history.pushState(null, '', `/app/servers/${GUILD}/reminders#top`);
			window.dispatchEvent(new PopStateEvent('popstate'));
		});

		expect(confirm).not.toHaveBeenCalled();
		expect(window.location.hash).toBe('#top');
	});

	it("doesn't ask once inactive", () => {
		const confirm = vi.fn(() => false);
		vi.stubGlobal('confirm', confirm);
		const { rerender } = renderHook(({ active }) => useLeaveGuard(active), { initialProps: { active: true } });
		rerender({ active: false });

		expect(navigate(`/app/servers/${GUILD}/settings`)).toBe(true);
		expect(confirm).not.toHaveBeenCalled();
	});
});
