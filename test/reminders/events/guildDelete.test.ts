import { beforeEach, describe, expect, it } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import guildDeleteEvent from '../../../src/reminders/events/guildDelete.ts';
import {
	createGuildReminder,
	getGuildReminders,
	getGuildSettings,
	getGuildStatusMessage,
	setGuildMasterEnabled,
	setGuildStatusMessage,
} from '../../../src/reminders/storage.ts';

beforeEach(() => {
	__resetForTests();
});

function serverWithReminders(guildId: string) {
	createGuildReminder({ guildId, label: 'raid', channelId: 'c1', intervalMinutes: 60, message: 'Raid night' });
	setGuildMasterEnabled(guildId, false);
	setGuildStatusMessage(guildId, 'c1', 'm1');
}

describe('guildDelete event (reminders)', () => {
	it("deletes the server's reminders, its pause and its status message when the bot leaves it, and no other server's", () => {
		serverWithReminders('g1');
		serverWithReminders('g2');

		guildDeleteEvent.execute({ id: 'g1' } as never);

		expect(getGuildReminders('g1')).toEqual([]);
		expect(getGuildSettings('g1')).toBeUndefined();
		expect(getGuildStatusMessage('g1')).toBeUndefined();
		expect(getGuildReminders('g2').map((reminder) => reminder.reminder_label)).toEqual(['raid']);
		expect(getGuildSettings('g2')?.master_enabled).toBe(0);
		expect(getGuildStatusMessage('g2')?.message_id).toBe('m1');
	});
});
