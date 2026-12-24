import { beforeEach, describe, expect, it } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import { changeCount } from '../../../src/core/liveUpdates.ts';
import guildDeleteEvent from '../../../src/ffxiv/events/guildDelete.ts';
import { getNewsSubscriptions, lodestoneTopic, setNewsSubscription } from '../../../src/ffxiv/lodestone/storage.ts';
import {
	addRecruit,
	getOpenRecruits,
	getRecruitSettings,
	recruitsTopic,
	setRecruitSettings,
} from '../../../src/ffxiv/recruit/storage.ts';

beforeEach(() => {
	__resetForTests();
});

function serverWithFfxiv(guildId: string) {
	setRecruitSettings(guildId, { channelId: 'c1' });
	addRecruit({ guildId, name: 'Kaze Arashi', note: '', addedBy: 'u1', addedAt: 1, dueAt: 2 });
	setNewsSubscription(guildId, 'topics', { channelId: 'c2', mentionRoleId: null }, 1);
}

describe('guildDelete event (FFXIV)', () => {
	it("deletes the server's trial members and Lodestone subscriptions when the bot leaves it, and no other server's", () => {
		serverWithFfxiv('g1');
		serverWithFfxiv('g2');

		guildDeleteEvent.execute({ id: 'g1' } as never);

		expect(getOpenRecruits('g1')).toEqual([]);
		expect(getRecruitSettings('g1')).toBeUndefined();
		expect(getNewsSubscriptions('g1')).toEqual([]);
		expect(getOpenRecruits('g2').map((recruit) => recruit.name)).toEqual(['Kaze Arashi']);
		expect(getRecruitSettings('g2')?.channel_id).toBe('c1');
		expect(getNewsSubscriptions('g2').map((subscription) => subscription.category)).toEqual(['topics']);
	});

	// Decision 0020: a topic is told only when something changed.
	it('tells no page when the server had no FFXIV data', () => {
		const counts = () => [changeCount(recruitsTopic('g9')), changeCount(lodestoneTopic('g9'))];
		const before = counts();

		guildDeleteEvent.execute({ id: 'g9' } as never);

		expect(counts()).toEqual(before);
	});

	// An FFXIV page still open on the server reads again, and ends as the server's gone.
	it("tells the server's open FFXIV pages", () => {
		serverWithFfxiv('g1');
		const before = [changeCount(recruitsTopic('g1')), changeCount(lodestoneTopic('g1'))];

		guildDeleteEvent.execute({ id: 'g1' } as never);

		expect([changeCount(recruitsTopic('g1')), changeCount(lodestoneTopic('g1'))]).toEqual([
			before[0]! + 1,
			before[1]! + 1,
		]);
	});
});
