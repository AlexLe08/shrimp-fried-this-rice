import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { followUpRefusal, type FollowUpsGuild } from '../../../src/ffxiv/recruit/followUpSettings.ts';

const GUILD = '100000000000000000';
const CHANNEL = '200000000000000001';
const moderator = { id: 'moderator' };

// The moderator can post with Mention Everyone, so only the role's own rule is left.
const guild: FollowUpsGuild = {
	id: GUILD,
	members: { me: null },
	channels: {
		cache: new Map([
			[
				CHANNEL,
				{
					id: CHANNEL,
					name: 'recruits',
					type: ChannelType.GuildText,
					permissionsFor: () => ({
						has: (bit: bigint) =>
							[
								PermissionFlagsBits.ViewChannel,
								PermissionFlagsBits.SendMessages,
								PermissionFlagsBits.MentionEveryone,
							].includes(bit),
					}),
				},
			],
		]),
	},
	roles: { cache: new Map([[GUILD, { id: GUILD, name: '@everyone', position: 0, mentionable: true }]]) },
};

describe('followUpRefusal', () => {
	it('refuses @everyone, as /recruit config does, even for a moderator who may mention everyone', () => {
		expect(
			followUpRefusal(guild, moderator, { channelId: CHANNEL, pingRoleId: GUILD, followUpDays: 30 }, undefined),
		).toBe('unknown-role');
	});
});
