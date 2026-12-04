import { EmbedBuilder, escapeMarkdown, type APIEmbedField } from 'discord.js';
import { fitTo } from '../core/discord.ts';
import type { CollectionItem } from './storage.ts';

// Discord refuses an embed past any of these (docs.discord.com, message
// resource's embed limits, checked 2026-12-04). The total counts the title,
// description, field names and values, footer and author together.
export const EMBED_LIMITS = {
	fields: 25,
	fieldName: 256,
	fieldValue: 1024,
	title: 256,
	description: 4096,
	total: 6000,
} as const;

const COLOR = 0x5865f2;

// Names are shown as typed: on a line of its own, "# Raid", "- Foo" or
// "1. Foo" would otherwise render as a heading or list, and "[x](url)" as a link.
function escapeName(name: string): string {
	return escapeMarkdown(name, { heading: true, bulletedList: true, numberedList: true, maskedLink: true });
}
const OBTAINED = '✅';
const MISSING = '❌';

interface Line {
	text: string;
	/** How many items the line stands for, to count what was left out. */
	items: number;
}

interface Section {
	category: string;
	heading: string;
	lines: Line[];
}

function byCategory(items: CollectionItem[]): { category: string; items: CollectionItem[] }[] {
	const groups = new Map<string, CollectionItem[]>();
	for (const item of items) {
		const group = groups.get(item.category);
		if (group) group.push(item);
		else groups.set(item.category, [item]);
	}
	return [...groups].map(([category, grouped]) => ({ category, items: grouped }));
}

/**
 * The sections' lines as fields, in order, until a field or the budget of
 * characters runs out; everything after that is left out, rather than a
 * later, shorter line jumping ahead of the ones it follows. A category
 * longer than one field continues in the next, as "Trials (2)".
 */
function pack(sections: Section[], budget: number): { fields: APIEmbedField[]; leftOut: number } {
	const fields: APIEmbedField[] = [];
	let used = 0;
	let leftOut = 0;
	let full = false;
	for (const section of sections) {
		let field: APIEmbedField | undefined;
		let part = 0;
		for (const line of section.lines) {
			const text = fitTo(line.text, EMBED_LIMITS.fieldValue);
			if (!full && field && field.value.length + 1 + text.length <= EMBED_LIMITS.fieldValue) {
				if (used + 1 + text.length <= budget) {
					field.value += `\n${text}`;
					used += 1 + text.length;
					continue;
				}
				full = true;
			}
			if (!full) {
				part++;
				const name = fitTo(part === 1 ? section.heading : `${section.category} (${part})`, EMBED_LIMITS.fieldName);
				if (fields.length < EMBED_LIMITS.fields && used + name.length + text.length <= budget) {
					field = { name, value: text };
					fields.push(field);
					used += name.length + text.length;
					continue;
				}
				full = true;
			}
			leftOut += line.items;
		}
	}
	return { fields, leftOut };
}

function leftOutNote(leftOut: number, category: string | undefined): string {
	const note = `…and ${leftOut} more not shown.`;
	return category === undefined ? `${note} Pick one with the category option to see a category in full.` : note;
}

/**
 * Fills the embed with the first of the layouts whose fields all fit, or
 * failing that the last one, cut short with a footer counting what was
 * left out.
 */
function fill(
	title: string,
	layouts: { sections: Section[]; note?: string }[],
	{ description, category, total }: { description: string[]; category: string | undefined; total: number },
): EmbedBuilder {
	const embed = titledEmbed(title);
	const describe = (note?: string) =>
		fitTo([...description, ...(note ? [note] : [])].join('\n'), EMBED_LIMITS.description);

	for (const layout of layouts) {
		const text = describe(layout.note);
		const packed = pack(layout.sections, EMBED_LIMITS.total - title.length - text.length);
		if (packed.leftOut === 0) return embed.setDescription(text).setFields(packed.fields);
	}

	const last = layouts[layouts.length - 1]!;
	const text = describe(last.note);
	// Room for the footer with the largest count it could show.
	const reserve = leftOutNote(total, category).length;
	const packed = pack(last.sections, EMBED_LIMITS.total - title.length - text.length - reserve);
	return embed
		.setDescription(text)
		.setFields(packed.fields)
		.setFooter({ text: leftOutNote(packed.leftOut, category) });
}

function titleOf(parts: string[], category: string | undefined): string {
	const title = [...parts, ...(category === undefined ? [] : [category])].map((part) => escapeName(part));
	return fitTo(title.join(' · '), EMBED_LIMITS.title);
}

function titledEmbed(title: string): EmbedBuilder {
	return new EmbedBuilder().setColor(COLOR).setTitle(title);
}

const NO_ITEMS = 'No items yet: a moderator adds them with `/collectionadmin item add`.';

export interface ProgressView {
	collectionName: string;
	memberName: string;
	/** Whether the member has joined the collection. */
	joined: boolean;
	/** The items shown: the collection's, or one category's, in order. */
	items: CollectionItem[];
	/** The ids of the items the member has. */
	obtained: ReadonlySet<number>;
	category?: string | undefined;
}

/**
 * A member's obtained and missing items by category, with a count. When
 * not everything fits, the missing items are named and the obtained ones
 * only counted per category, as missing ones are what a member plans
 * around; when even that doesn't fit, it's cut short.
 */
export function buildProgressEmbed(view: ProgressView): EmbedBuilder {
	const title = titleOf([view.memberName, view.collectionName], view.category);
	const has = (item: CollectionItem) => view.obtained.has(item.id);
	const description = [`**${view.items.filter(has).length} / ${view.items.length}** obtained`];
	if (!view.joined) {
		description.push(`${escapeName(view.memberName)} hasn't joined this collection, so everything shows as missing.`);
	}
	if (view.items.length === 0) return titledEmbed(title).setDescription([...description, NO_ITEMS].join('\n'));

	const groups = byCategory(view.items).map((group) => {
		const obtained = group.items.filter(has).length;
		return { ...group, obtained, heading: `${escapeName(group.category)} · ${obtained} / ${group.items.length}` };
	});
	const full: Section[] = groups.map((group) => ({
		category: escapeName(group.category),
		heading: group.heading,
		lines: group.items.map((item) => ({
			text: `${has(item) ? OBTAINED : MISSING} ${escapeName(item.name)}`,
			items: 1,
		})),
	}));
	const compact: Section[] = groups.map((group) => {
		const counted: Line[] =
			group.obtained === 0
				? []
				: [
						{
							text:
								group.obtained === group.items.length
									? `${OBTAINED} All ${group.obtained} obtained`
									: `${OBTAINED} ${group.obtained} obtained`,
							items: group.obtained,
						},
					];
		const missing = group.items
			.filter((item) => !has(item))
			.map((item) => ({ text: `${MISSING} ${escapeName(item.name)}`, items: 1 }));
		return { category: escapeName(group.category), heading: group.heading, lines: [...counted, ...missing] };
	});

	return fill(
		title,
		[
			{ sections: full },
			{
				sections: compact,
				note:
					view.category === undefined
						? 'Obtained items are counted, not named, to fit: pick a `category` to see them.'
						: 'Obtained items are counted, not named, to fit.',
			},
		],
		{ description, category: view.category, total: view.items.length },
	);
}

export interface CatalogView {
	collectionName: string;
	/** The items shown: the collection's, or one category's, in order. */
	items: CollectionItem[];
	category?: string | undefined;
}

/** A collection's items by category. */
export function buildCatalogEmbed(view: CatalogView): EmbedBuilder {
	const title = titleOf([view.collectionName], view.category);
	if (view.items.length === 0) return titledEmbed(title).setDescription(NO_ITEMS);

	const groups = byCategory(view.items);
	const items = `${view.items.length} item${view.items.length === 1 ? '' : 's'}`;
	const categories = groups.length === 1 ? '1 category' : `${groups.length} categories`;
	const description = [view.category === undefined ? `${items} in ${categories}` : items];
	const sections: Section[] = groups.map((group) => ({
		category: escapeName(group.category),
		heading: `${escapeName(group.category)} · ${group.items.length}`,
		lines: group.items.map((item) => ({ text: escapeName(item.name), items: 1 })),
	}));
	return fill(title, [{ sections }], { description, category: view.category, total: view.items.length });
}
