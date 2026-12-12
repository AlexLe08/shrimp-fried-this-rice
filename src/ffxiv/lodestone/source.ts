// What the Lodestone poller (C2) reads news through, so a second source (the
// Atom feed, if the news API's misses prove common) can be added beside the
// news API without touching the poller (docs/plans/ffxiv-page.md, C1).

/** The Lodestone's regions and languages, as the news API names them. */
export const LOCALES = ['na', 'eu', 'fr', 'de', 'jp'] as const;
export type Locale = (typeof LOCALES)[number];

/**
 * The bot checks a locale itself: the news API answers an unknown one with
 * NA's items instead of refusing it, so a typo would post English news.
 */
export function isLocale(value: unknown): value is Locale {
	return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

export const CATEGORIES = ['topics', 'notices', 'maintenance', 'updates', 'status', 'developers'] as const;
export type Category = (typeof CATEGORIES)[number];

/** A maintenance's announced window, in ms since the epoch, as given: the end may come before the start. */
export interface NewsWindow {
	start: number;
	end: number;
}

export interface NewsItem {
	/** Of any length: the developers' blog's are tag URIs, not hashes. */
	id: string;
	/** Always `https`, as it goes into an embed. */
	url: string;
	title: string;
	/** Ms since the epoch. */
	publishedAt: number;
	description?: string;
	/** Always `https`. */
	imageUrl?: string;
	/** Maintenance only, and only where the source gives both times (not `fr` or `jp`). */
	window?: NewsWindow;
}

export type LatestNews = Record<Category, NewsItem[]>;

export interface NewsSource {
	/** The newest items of every category, newest first as the source lists them; throws when the source can't be read. */
	latest(locale: Locale, signal: AbortSignal): Promise<LatestNews>;
}
