import { useEffect, useSyncExternalStore } from 'react';

/*
 * Moving between /app's pages without loading the site again (the roadmap's
 * client-side navigation, from decision 0039's options): the page swaps in
 * place, and the server's navigation keeps the summary it loaded, so one pass
 * down a server's pages asks the bot about 11 times instead of 18. Written by
 * hand rather than with a router library: a runtime dependency is the owner's
 * call, and `routeOf` already matches the paths.
 */

export const LEAVE_QUESTION = "You have changes you haven't saved. Leave this page and lose them?";

const listeners = new Set<() => void>();
const guards = new Set<symbol>();
// The path the app shows, to put back when Back is pressed over unsaved changes and the member stays.
let shownPath: string | null = null;
let fullLoads = false;

function notify(): void {
	for (const listener of listeners) listener();
}

function locationPath(): string {
	return window.location.pathname + window.location.search + window.location.hash;
}

// Whether the member, asked, would rather stay. Not asked on a full load, where `beforeunload` asks.
function staysOnUnsaved(): boolean {
	return guards.size > 0 && !window.confirm(LEAVE_QUESTION);
}

const withoutHash = (path: string) => path.split('#')[0];

function onPopState(): void {
	// Back to a page of the old site would still be the old bundle's: load the new one instead.
	if (fullLoads) return window.location.reload();
	// A jump within the page (a #hash, or Back from one) leaves nothing to ask about.
	if (shownPath !== null && withoutHash(shownPath) === withoutHash(locationPath())) {
		shownPath = locationPath();
		return;
	}
	if (shownPath !== null && staysOnUnsaved()) {
		// The address has already moved: put the page's own back, as a new entry. Forward's
		// entries are lost with it, the usual price of undoing a popstate, which can't be cancelled.
		window.history.pushState(null, '', shownPath);
		return;
	}
	shownPath = locationPath();
	notify();
}

function subscribe(listener: () => void): () => void {
	if (listeners.size === 0) {
		shownPath = locationPath();
		window.addEventListener('popstate', onPopState);
	}
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) window.removeEventListener('popstate', onPopState);
	};
}

const pathname = () => window.location.pathname;

/** The path the browser shows, following `navigate` and Back and Forward. */
export function useLocationPath(): string {
	return useSyncExternalStore(subscribe, pathname);
}

/**
 * Opens another of /app's pages: in place, or with a full load once the bot
 * reports it was updated (`setFullLoads`), so the next page comes from the new
 * site. `replace` leaves the page out of the history, as a redirect does.
 * False if the member chose to stay with unsaved changes.
 */
export function navigate(path: string, { replace = false }: { replace?: boolean } = {}): boolean {
	if (fullLoads) {
		if (replace) window.location.replace(path);
		else window.location.assign(path);
		return true;
	}
	// The page already open: nothing to add to the history, and no question whose answer a page that stays couldn't honour.
	if (!replace && path === locationPath()) return true;
	if (staysOnUnsaved()) return false;
	if (replace) window.history.replaceState(null, '', path);
	else window.history.pushState(null, '', path);
	shownPath = locationPath();
	// A new page starts at its top; Back and Forward leave the browser's own restoring alone.
	if (!replace) window.scrollTo(0, 0);
	notify();
	return true;
}

/** Whether links load the site again rather than swap the page in place. */
export function setFullLoads(on: boolean): void {
	fullLoads = on;
}

/**
 * While `active`, moving to another of /app's pages asks first, as closing
 * the tab does with `beforeunload` (which the page still sets for that).
 */
export function useLeaveGuard(active: boolean): void {
	useEffect(() => {
		if (!active) return;
		const guard = Symbol('unsaved');
		guards.add(guard);
		return () => {
			guards.delete(guard);
		};
	}, [active]);
}

/**
 * The /app path a click on a link should open in place, or null where the
 * browser should have it: another site, a bot path (`/login`, `/logout`), a
 * new tab or window (modifier keys, middle button, `target`), a download, a
 * jump within the page, or a click something else already handled.
 */
export function inAppTarget(event: MouseEvent): string | null {
	if (event.defaultPrevented || event.button !== 0) return null;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
	const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
	if (!(link instanceof HTMLAnchorElement)) return null;
	if ((link.target !== '' && link.target !== '_self') || link.hasAttribute('download')) return null;
	const url = new URL(link.href);
	if (url.origin !== window.location.origin) return null;
	if (url.pathname !== '/app' && !url.pathname.startsWith('/app/')) return null;
	if (url.hash !== '' && url.pathname === window.location.pathname && url.search === window.location.search) {
		return null;
	}
	return url.pathname + url.search + url.hash;
}

/** Every plain click on a link to one of /app's pages opens it in place. */
export function useInAppLinks(): void {
	useEffect(() => {
		const onClick = (event: MouseEvent) => {
			if (fullLoads) return;
			const path = inAppTarget(event);
			if (path === null) return;
			event.preventDefault();
			navigate(path);
		};
		document.addEventListener('click', onClick);
		return () => document.removeEventListener('click', onClick);
	}, []);
}

export function __resetNavigationForTests(): void {
	guards.clear();
	fullLoads = false;
	shownPath = null;
}
