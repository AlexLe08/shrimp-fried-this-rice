import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
	adminMayChoose,
	botCanPostIn,
	channelChoices,
	memberCanView,
	type PostChannelCandidate,
	type PostChannelsGuild,
} from '../../src/core/postChannels.ts';

const admin = { id: 'admin' };
const me = { id: 'bot' };
const VIEW = PermissionFlagsBits.ViewChannel;
const SEND = PermissionFlagsBits.SendMessages;

function channel(id: string, name: string, type: ChannelType, can: Map<object, bigint[]>): PostChannelCandidate {
	return { id, name, type, permissionsFor: (who) => ({ has: (bit) => (can.get(who) ?? []).includes(bit) }) };
}

function guild(channels: PostChannelCandidate[], withMe = true): PostChannelsGuild {
	return {
		members: withMe ? { me } : {},
		channels: { cache: new Map(channels.map((c) => [c.id, c])) },
	};
}

const both = (adminCan: bigint[], botCan: bigint[]) =>
	new Map<object, bigint[]>([
		[admin, adminCan],
		[me, botCan],
	]);

const general = channel('1', 'general', ChannelType.GuildText, both([VIEW, SEND], [VIEW, SEND]));
const news = channel('2', 'announcements', ChannelType.GuildAnnouncement, both([VIEW, SEND], [VIEW]));
const readOnly = channel('3', 'rules', ChannelType.GuildText, both([VIEW], [VIEW, SEND]));
const unseen = channel('5', 'hidden', ChannelType.GuildText, both([SEND], [VIEW, SEND]));
const voice = channel('4', 'lounge', ChannelType.GuildVoice, both([VIEW, SEND], [VIEW, SEND]));

describe('channelChoices', () => {
	it("lists the text and announcement channels the admin can view and send in, by name, with the bot's own", () => {
		expect(channelChoices(guild([general, news, readOnly, unseen, voice]), admin)).toEqual([
			{ id: '2', name: 'announcements', botCanPost: false },
			{ id: '1', name: 'general', botCanPost: true },
		]);
	});
});

describe('adminMayChoose', () => {
	it('takes only one of the choices', () => {
		const server = guild([general, news, readOnly, unseen, voice]);

		expect(adminMayChoose(server, admin, '1')).toBe(true);
		expect(adminMayChoose(server, admin, '2')).toBe(true);
		expect(adminMayChoose(server, admin, '3')).toBe(false);
		expect(adminMayChoose(server, admin, '4')).toBe(false);
		expect(adminMayChoose(server, admin, '5')).toBe(false);
		expect(adminMayChoose(server, admin, '6')).toBe(false);
	});
});

describe('botCanPostIn', () => {
	it("is false before discord.js has the bot's member", () => {
		expect(botCanPostIn(guild([general], false), general)).toBe(false);
	});
});

describe('memberCanView', () => {
	it('needs View Channel', () => {
		expect(memberCanView(readOnly, admin)).toBe(true);
		expect(memberCanView(readOnly, { id: 'stranger' })).toBe(false);
	});
});
