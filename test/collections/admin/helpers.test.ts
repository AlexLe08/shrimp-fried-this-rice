import { describe, expect, it } from 'vitest';
import { dashboardEntriesNotice, memberRemovedNotice } from '../../../src/collections/admin/helpers.ts';
import { DISCORD_MESSAGE_LIMIT } from '../../../src/core/discord.ts';
import { MAX_ITEM_NAME_LENGTH } from '../../../src/collections/storage.ts';

describe('dashboardEntriesNotice', () => {
	const notice = (obtained: string[], missing: string[], collectionName = 'Mounts') =>
		dashboardEntriesNotice({ memberId: 'm1', moderatorId: 'mod1', collectionName, obtained, missing });

	it('names only the kind of change made, with the undo for it', () => {
		expect(notice([], ['Fox'])).toBe(
			[
				'<@m1>, <@mod1> changed your entries in **Mounts** on the dashboard.',
				'Marked as not obtained: **Fox**',
				'If any is wrong, `/collection add` marks one you have, or tick it yourself on the collections page.',
			].join('\n'),
		);
		expect(notice(['Kirin'], [])).toContain(
			"\nIf any is wrong, `/collection remove` undoes one you don't have, or tick it yourself",
		);
		expect(notice(['Kirin'], [])).not.toContain('not obtained');
	});

	// Typed by moderators or imported: a `*` or `_` isn't markdown.
	it('escapes markdown in item and collection names', () => {
		expect(notice(['*Shiny* _Kirin_'], [], 'My **mounts**')).toContain(
			'**My \\*\\*mounts\\*\\*** on the dashboard.\nMarked as obtained: **\\*Shiny\\* \\_Kirin\\_**',
		);
	});

	// Decision 0024: past Discord's 2000 characters, the first items and a count.
	it('fits a Save of a whole collection under Discord’s limit, counting the items left out', () => {
		const names = (prefix: string, count: number) =>
			Array.from({ length: count }, (_, i) => `${prefix}${i}`.padEnd(MAX_ITEM_NAME_LENGTH, 'x'));
		const obtained = names('got', 300);
		const missing = names('lost', 200);

		const content = notice(obtained, missing);

		expect(content.length).toBeLessThanOrEqual(DISCORD_MESSAGE_LIMIT);
		const shownCount = content.split('**').filter((part) => /^got\d/.test(part)).length;
		expect(shownCount).toBeGreaterThan(0);
		expect(content).toContain(` and ${300 - shownCount} more\n`);
		// None of the second list fits after the first's: it's counted whole.
		expect(content).toContain('Marked as not obtained: 200 more\n');
	});

	it('shows every item when they fit', () => {
		const content = notice(['A', 'B'], ['C']);

		expect(content).not.toContain('more');
		expect(content).toContain('Marked as obtained: **A**, **B**\nMarked as not obtained: **C**\n');
	});
});

describe('memberRemovedNotice', () => {
	const notice = { memberId: 'm1', moderatorId: 'mod1', collectionName: 'FF14 *Mounts*', entries: 1 };

	it("words the command's notice", () => {
		expect(memberRemovedNotice({ ...notice, onDashboard: false })).toBe(
			'<@m1>, <@mod1> took you out of **FF14 \\*Mounts\\***, with your entries (1 item obtained). If that was a mistake, `/collection join` puts you back, though your entries need adding again.',
		);
	});

	it("words the dashboard's, naming it and the page's Join", () => {
		expect(memberRemovedNotice({ ...notice, entries: 12, onDashboard: true })).toBe(
			'<@m1>, <@mod1> took you out of **FF14 \\*Mounts\\*** on the dashboard, with your entries (12 items obtained). If that was a mistake, `/collection join`, or Join on the collections page, puts you back, though your entries need adding again.',
		);
	});
});
