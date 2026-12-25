import { describe, it, expect, vi } from 'vitest';
import { DiscordAPIError, MessageFlags } from 'discord.js';
import {
	CODE,
	MAX_CHOICES,
	describeDiscordFailure,
	discordTime,
	fitLines,
	fitTo,
	highestFirst,
	isAbove,
	isNoLongerMember,
	discordRefusalCode,
	isRefusedByDiscord,
	isSnowflake,
	rankChoices,
	replyEphemeral,
	DISCORD_MESSAGE_LIMIT,
} from '../../src/core/discord.ts';
import { discordError } from '../mocks.ts';

describe('replyEphemeral', () => {
	it('replies with the content, visible only to the user', async () => {
		const interaction = { reply: vi.fn().mockResolvedValue(undefined) };
		await replyEphemeral(interaction as never, 'hi');
		expect(interaction.reply).toHaveBeenCalledWith({ content: 'hi', flags: MessageFlags.Ephemeral });
	});
});

describe('discordTime', () => {
	it('builds a timestamp in whole seconds, rounded down', () => {
		expect(discordTime(1_700_000_000_999, 'R')).toBe('<t:1700000000:R>');
		expect(discordTime(1_700_000_000_000, 'f')).toBe('<t:1700000000:f>');
	});
});

describe('fitLines', () => {
	it('joins every line when they fit', () => {
		expect(fitLines(['a', 'b', 'c'], 5)).toBe('a\nb\nc');
	});

	it('leaves out the lines that do not fit and says how many', () => {
		expect(fitLines(['aaa', 'bbb', 'ccc'], 10, { more: (n) => `+${n}` })).toBe('aaa\nbbb+1');
	});

	it('counts the "more" text towards the limit', () => {
		// 'aaa\nbbb' fits in 8 alone, but not with '+1' after it.
		expect(fitLines(['aaa', 'bbb', 'ccc'], 8, { more: (n) => `+${n}` })).toBe('aaa+2');
	});

	it('returns only the "more" text when no line fits', () => {
		expect(fitLines(['aaaaaa', 'b'], 3, { more: (n) => `+${n}` })).toBe('+2');
	});

	it('stops at the limit without a "more" text', () => {
		expect(fitLines(['aa', 'bb', 'cc'], 6, { separator: ' ' })).toBe('aa bb');
	});

	it('returns an empty string for no lines', () => {
		expect(fitLines([], 10, { more: (n) => `+${n}` })).toBe('');
	});

	it('uses the Discord message limit of 2000 characters', () => {
		expect(DISCORD_MESSAGE_LIMIT).toBe(2000);
	});
});

describe('fitTo', () => {
	it('returns text that fits unchanged', () => {
		expect(fitTo('abc', 3)).toBe('abc');
	});

	it('cuts to the limit, ellipsis included', () => {
		expect(fitTo('abcdef', 4)).toBe('abc…');
	});

	it('never cuts an emoji in half', () => {
		// '😀' is two UTF-16 units: with room for one before the ellipsis, it's dropped whole.
		expect(fitTo('a😀b', 3)).toBe('a…');
	});
});

describe('isRefusedByDiscord', () => {
	it('is true for a 4xx answer from Discord', () => {
		expect(isRefusedByDiscord(discordError(50013, 403))).toBe(true);
		expect(isRefusedByDiscord(discordError(50007, 400))).toBe(true);
	});

	it('is false for a rate limit, a server error or another error', () => {
		expect(isRefusedByDiscord(discordError(0, 429))).toBe(false);
		expect(isRefusedByDiscord(discordError(0, 500))).toBe(false);
		expect(isRefusedByDiscord(new Error('socket hang up'))).toBe(false);
	});
});

describe('discordRefusalCode', () => {
	it("is Discord's code when it refused, and null for anything else", () => {
		expect(discordRefusalCode(discordError(50013, 403))).toBe(50013);
		expect(discordRefusalCode(discordError(50013, 429))).toBeNull();
		expect(discordRefusalCode(discordError(50013, 500))).toBeNull();
		expect(discordRefusalCode(new Error('socket hang up'))).toBeNull();
	});
});

describe('CODE', () => {
	it('matches inline code and code blocks, not plain text', () => {
		expect('a `b` c ```d\ne``` f'.match(CODE)).toEqual(['`b`', '```d\ne```']);
	});
});

describe('describeDiscordFailure', () => {
	it("gives the status, code and message, never the request's URL", () => {
		const error = new DiscordAPIError(
			{ message: 'Unknown Webhook', code: 10015 },
			10015,
			404,
			'DELETE',
			'https://discord.com/api/v10/webhooks/1/the-token',
			{},
		);
		const described = describeDiscordFailure(error);
		expect(described).toBe('404 10015 Unknown Webhook');
		expect(described).not.toContain('the-token');
	});

	it('leaves out what it lacks, and describes a non-error as nothing', () => {
		expect(describeDiscordFailure(new Error('socket hang up'))).toBe('socket hang up');
		expect(describeDiscordFailure(null)).toBe('');
		expect(describeDiscordFailure('a string')).toBe('');
	});
});

describe('isNoLongerMember', () => {
	it('is true for Unknown Member and Unknown User only', () => {
		expect(isNoLongerMember(discordError(10007, 404))).toBe(true);
		expect(isNoLongerMember(discordError(10013, 404))).toBe(true);
		expect(isNoLongerMember(discordError(50001, 403))).toBe(false);
		expect(isNoLongerMember(new Error('network'))).toBe(false);
		expect(isNoLongerMember(null)).toBe(false);
	});
});

describe('rankChoices', () => {
	const key = (s: string) => s;

	it('puts keys starting with what was typed first, then ones containing it, each alphabetically', () => {
		expect(rankChoices(['zalpha', 'alpha', 'beta', 'xalp', 'alps'], ' ALP ', key)).toEqual([
			'alpha',
			'alps',
			'xalp',
			'zalpha',
		]);
	});

	it("offers everything for nothing typed, up to Discord's 25", () => {
		const items = Array.from({ length: 30 }, (_, i) => `item${String(i).padStart(2, '0')}`);
		expect(rankChoices(items, '', key)).toEqual(items.slice(0, MAX_CHOICES));
	});
});

describe('isAbove', () => {
	it('goes by position, and between equal positions the older (lower ID) role is above', () => {
		expect(isAbove({ id: '20', position: 5 }, { id: '10', position: 4 })).toBe(true);
		expect(isAbove({ id: '10', position: 5 }, { id: '20', position: 5 })).toBe(true);
		expect(isAbove({ id: '20', position: 5 }, { id: '10', position: 5 })).toBe(false);
		expect(isAbove({ id: '10', position: 5 }, { id: '10', position: 5 })).toBe(false);
	});
});

describe('highestFirst', () => {
	it('lists roles highest first, the older of two at one position first', () => {
		const roles = [
			{ id: '30', position: 1 },
			{ id: '20', position: 5 },
			{ id: '10', position: 5 },
			{ id: '40', position: 9 },
		];
		expect(roles.sort(highestFirst).map((role) => role.id)).toEqual(['40', '10', '20', '30']);
	});
});

describe('isSnowflake', () => {
	it('takes 17 to 20 digits as a string', () => {
		expect(isSnowflake('12345678901234567')).toBe(true);
		expect(isSnowflake('12345678901234567890')).toBe(true);
	});

	it('refuses anything else', () => {
		for (const value of [
			'1234567890123456',
			'123456789012345678901',
			'1234567890123456a',
			' 12345678901234567',
			123456789012345678,
			null,
		]) {
			expect(isSnowflake(value)).toBe(false);
		}
	});
});
