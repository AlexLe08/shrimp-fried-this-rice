import type { Category, Locale } from './source.ts';

// Announcements other than maintenance that give a date: a season, a
// seasonal event, a live broadcast (C4; Track C's "Events for other
// announcements"). Their dates are in the post's own words, so the bot
// doesn't read them (that's C5's `auto`): a post that looks like one carries
// a Create event button, and a moderator types the times.

/** The categories such announcements come in; maintenance has its own events (C3). */
const ANNOUNCEMENT_CATEGORIES: readonly Category[] = ['topics', 'notices'];

// Title patterns from the NA topics and notices C0 saved: "Starlight
// Celebration Begins December 17!", "Crucible Rankings Season 2 Commences!",
// "Letter from the Producer LIVE Part XCIV Airs Friday, December 4!",
// "Resumption of Automatic Housing Demolition Timer". English only: other
// regions' posts get no button (the patterns can be extended per language).
// A false match costs only a button no one presses.
const PATTERNS = [
	/\b(begins?|commences?|starts?|airs|returns?|concludes?)\b/i,
	/\b(season|series) \d+\b/i,
	/\bletter from the producer live\b/i,
	/\bhousing demolition\b/i,
	/\b(celebration|festival|fan fest|treasure trove|world tour|tournament)\b/i,
];

/** The regions whose titles the patterns read. */
export const ENGLISH_LOCALES: readonly Locale[] = ['na', 'eu'];

/** Whether a post looks like a dated announcement, and so may carry a Create event button. */
export function isDatedAnnouncement(locale: Locale, category: Category, title: string): boolean {
	return (
		ENGLISH_LOCALES.includes(locale) &&
		ANNOUNCEMENT_CATEGORIES.includes(category) &&
		PATTERNS.some((pattern) => pattern.test(title))
	);
}
