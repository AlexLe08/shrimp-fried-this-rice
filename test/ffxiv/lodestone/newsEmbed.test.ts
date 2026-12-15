import { describe, expect, it } from 'vitest';
import type { APIEmbed } from 'discord.js';
import { CREATE_EVENT_BUTTON, newsMessage, withoutMaskedLinks } from '../../../src/ffxiv/lodestone/newsEmbed.ts';
import type { NewsItem } from '../../../src/ffxiv/lodestone/source.ts';

const PUBLISHED = Date.UTC(2026, 11, 8, 8, 40);

const topic: NewsItem = {
	id: 'abc',
	url: 'https://na.finalfantasyxiv.com/lodestone/topics/detail/abc',
	title: 'The Moogle Treasure Trove Returns!',
	publishedAt: PUBLISHED,
	description: 'Collect irregular tomestones to trade for rewards.',
	imageUrl: 'https://img.finalfantasyxiv.com/t/abc.png',
};

const maintenance: NewsItem = {
	id: 'def',
	url: 'https://na.finalfantasyxiv.com/lodestone/news/detail/def',
	title: 'All Worlds Maintenance (Dec. 9)',
	publishedAt: PUBLISHED,
	window: { start: Date.UTC(2026, 11, 9, 8), end: Date.UTC(2026, 11, 9, 12) },
};

function embedOf(message: ReturnType<typeof newsMessage>): APIEmbed {
	return (message.embeds![0] as { toJSON(): APIEmbed }).toJSON();
}

describe('newsMessage', () => {
	it('links the title, labels the category, credits the source and dates the post', () => {
		const embed = embedOf(newsMessage('topics', topic, null));
		expect(embed).toMatchObject({
			author: { name: 'Lodestone · Topic' },
			title: topic.title,
			url: topic.url,
			description: topic.description,
			image: { url: topic.imageUrl },
			footer: { text: 'via Lodestone News' },
			timestamp: new Date(PUBLISHED).toISOString(),
		});
		expect(embed.color).toEqual(expect.any(Number));
	});

	it('leaves no masked link in a summary, so it shows where it leads (decision 0036)', () => {
		const masked = { ...topic, description: 'Read [the patch notes](https://elsewhere.example/login) now.' };
		expect(embedOf(newsMessage('topics', masked, null)).description).toBe(
			'Read \\[the patch notes](https://elsewhere.example/login) now.',
		);
	});

	it('pings no one without a role', () => {
		const message = newsMessage('topics', topic, null);
		expect(message.content).toBeUndefined();
		expect(message.allowedMentions).toEqual({ parse: [], roles: [] });
	});

	it('pings only the chosen role, above the embed', () => {
		const message = newsMessage('topics', topic, 'r1');
		expect(message.content).toBe('<@&r1>');
		expect(message.allowedMentions).toEqual({ parse: [], roles: ['r1'] });
	});

	it("shows a maintenance's window in each reader's time zone", () => {
		const embed = embedOf(newsMessage('maintenance', maintenance, null));
		expect(embed.author?.name).toBe('Lodestone · Maintenance');
		expect(embed.description).toBe(
			`**When:** <t:${maintenance.window!.start / 1000}:f> to <t:${maintenance.window!.end / 1000}:f>`,
		);
		expect(embed.image).toBeUndefined();
	});

	it('leaves out a window that ends before it starts', () => {
		const backwards = { ...maintenance, window: { start: maintenance.window!.end, end: maintenance.window!.start } };
		expect(embedOf(newsMessage('maintenance', backwards, null)).description).toBeUndefined();
	});

	it('cuts a title and description to what Discord accepts, keeping the window', () => {
		const long = { ...maintenance, title: 'T'.repeat(300), description: 'D'.repeat(5000) };
		const embed = embedOf(newsMessage('maintenance', long, null));
		expect(embed.title).toHaveLength(256);
		expect(embed.description).toHaveLength(4096);
		expect(embed.description).toMatch(/^\*\*When:\*\* <t:\d+:f> to <t:\d+:f>\n\nD+…$/);
	});

	it('labels the developers’ blog', () => {
		expect(embedOf(newsMessage('developers', topic, null)).author?.name).toBe("Lodestone · Developers' Blog");
	});
	it('carries a Create event button only when asked', () => {
		const post = { id: 't1', url: 'https://na.finalfantasyxiv.com/x', title: 'Season 3 Begins!', publishedAt: 0 };
		expect(newsMessage('topics', post, null).components).toBeUndefined();
		const [row] = newsMessage('topics', post, null, true).components as { toJSON(): unknown }[];
		expect(row!.toJSON()).toMatchObject({
			components: [{ custom_id: CREATE_EVENT_BUTTON, label: 'Create event' }],
		});
	});
});

describe('withoutMaskedLinks', () => {
	it.each([
		[
			'two links on a line',
			'[a](https://x.example) then [b](https://y.example)',
			'\\[a](https://x.example) then \\[b](https://y.example)',
		],
		[
			'a link after a bracketed word',
			'See [note] and [b](https://y.example).',
			'See \\[note] and \\[b](https://y.example).',
		],
		['link text across a line', '[Click\nhere](https://y.example)', '\\[Click\nhere](https://y.example)'],
		['a backslash the source wrote before it', '\\[b](https://y.example)', '\\\\\\[b](https://y.example)'],
	])('escapes %s', (_what, text, escaped) => {
		expect(withoutMaskedLinks(text)).toBe(escaped);
	});

	it('leaves plain text and a bare URL as they are', () => {
		const text = 'Patch 7.5 notes: https://na.finalfantasyxiv.com/a_b*c — *new* items | more';
		expect(withoutMaskedLinks(text)).toBe(text);
	});
});
