import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
	adminMayChoose,
	botCanPostIn,
	canPing,
	channelChoices,
	choosableChannels,
	memberCanView,
	pingableRoles,
	pingRoleRefusal,
	type PingRole,
	type PingRolesGuild,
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

describe('choosableChannels', () => {
	it('keeps to the types asked for, by name', () => {
		const all = guild([general, news, readOnly, unseen, voice]);
		expect(choosableChannels(all, admin).map((c) => c.name)).toEqual(['announcements', 'general']);
		expect(choosableChannels(all, admin, (type) => type === ChannelType.GuildText).map((c) => c.name)).toEqual([
			'general',
		]);
	});
});

it('channelChoices keeps to the types asked for', () => {
	expect(channelChoices(guild([general, news]), admin, (type) => type === ChannelType.GuildText)).toEqual([
		{ id: '1', name: 'general', botCanPost: true },
	]);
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

describe('ping roles', () => {
	const EVERYONE = PermissionFlagsBits.MentionEveryone;
	const role = (id: string, name: string, position: number, mentionable: boolean): PingRole => ({
		id,
		name,
		position,
		mentionable,
	});
	const open = role('r1', 'Officers', 2, true);
	const quiet = role('r2', 'Quiet', 5, false);
	const everyone = role('g1', '@everyone', 0, true);
	const pinging = channel('6', 'pings', ChannelType.GuildText, both([VIEW, SEND, EVERYONE], [VIEW, SEND]));

	function rolesGuild(): PingRolesGuild {
		return {
			...guild([general, pinging]),
			id: 'g1',
			roles: { cache: new Map([open, quiet, everyone].map((r) => [r.id, r])) },
		};
	}

	it('lets anyone ping a role anyone may mention, and a quiet one only with Mention Everyone in the channel', () => {
		expect(canPing(open, general, admin)).toBe(true);
		expect(canPing(quiet, general, admin)).toBe(false);
		expect(canPing(quiet, pinging, admin)).toBe(true);
		expect(canPing(quiet, pinging, null)).toBe(false);
	});

	it('refuses @everyone, a role not there, and a quiet one where the chooser lacks Mention Everyone', () => {
		const g = rolesGuild();
		expect(pingRoleRefusal(g, admin, { roleId: 'g1', channelId: '1' }, undefined)).toBe('unknown-role');
		expect(pingRoleRefusal(g, admin, { roleId: 'gone', channelId: '1' }, undefined)).toBe('unknown-role');
		expect(pingRoleRefusal(g, admin, { roleId: 'r2', channelId: '1' }, undefined)).toBe('role-not-pingable');
		expect(pingRoleRefusal(g, admin, { roleId: 'r2', channelId: '6' }, undefined)).toBeNull();
		expect(pingRoleRefusal(g, admin, { roleId: 'r1', channelId: '1' }, undefined)).toBeNull();
	});

	it('leaves a quiet role someone else chose, while neither it nor the channel changes', () => {
		const g = rolesGuild();
		const saved = { roleId: 'r2', channelId: '1' };
		expect(pingRoleRefusal(g, admin, { roleId: 'r2', channelId: '1' }, saved)).toBeNull();
		expect(pingRoleRefusal(g, admin, { roleId: 'r2', channelId: '6' }, { roleId: 'r2', channelId: '2' })).toBeNull();
		expect(pingRoleRefusal(g, admin, { roleId: 'r2', channelId: '1' }, { roleId: 'r2', channelId: '2' })).toBe(
			'role-not-pingable',
		);
	});

	it('lists every role but @everyone, highest first, saying whether anyone may mention it', () => {
		expect(pingableRoles(rolesGuild())).toEqual([
			{ id: 'r2', name: 'Quiet', mentionable: false },
			{ id: 'r1', name: 'Officers', mentionable: true },
		]);
	});
});
