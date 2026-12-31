import { describe, expect, it } from 'vitest';
import { isChannelChoice, pingLines } from '../src/choices.ts';

describe('isChannelChoice', () => {
	it('takes a channel with its id, name and whether the bot can post', () => {
		expect(isChannelChoice({ id: '1', name: 'general', botCanPost: false })).toBe(true);
	});

	it('refuses anything missing one', () => {
		expect(isChannelChoice({ id: '1', name: 'general' })).toBe(false);
		expect(isChannelChoice({ id: 1, name: 'general', botCanPost: true })).toBe(false);
		expect(isChannelChoice(null)).toBe(false);
	});
});

describe('pingLines', () => {
	it('says nothing when it pings no one, or the bot reaches the role', () => {
		expect(pingLines(null)).toEqual([]);
		expect(pingLines({ exists: true, botCanPing: true })).toEqual([]);
	});

	it('marks a deleted role, before whether the bot reaches it', () => {
		expect(pingLines({ exists: false, botCanPing: false })).toEqual([
			{ text: 'The role it pinged was deleted, so it pings no one.', problem: true },
		]);
	});

	it("marks a role the bot can't reach", () => {
		expect(pingLines({ exists: true, botCanPing: false })).toEqual([
			{
				text: 'The bot may not reach the role: allow anyone to mention it, or give the bot Mention Everyone in the channel.',
				problem: true,
			},
		]);
	});
});
