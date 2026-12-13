import { describe, it, expect, vi, beforeEach } from 'vitest';

const reminderChecks = [{ name: 'Guild reminder', run: vi.fn() }];
const recruitCheck = { name: 'Recruit follow-up', run: vi.fn() };
const lodestoneCheck = { name: 'Lodestone news', run: vi.fn() };
const automationCheck = { name: 'Automation runs', run: vi.fn() };
const backupCheck = { name: 'Daily backup', run: vi.fn() };
const offsiteCheck = { name: 'Off-VM backup', run: vi.fn() };
const notifyOwner = vi.fn();

vi.mock('../../../src/core/scheduler.ts', () => ({
	startScheduler: vi.fn(),
}));
vi.mock('../../../src/reminders/dueReminders.ts', () => ({
	dueReminderChecks: vi.fn(() => reminderChecks),
}));
vi.mock('../../../src/ffxiv/recruit/followUps.ts', () => ({
	recruitFollowUpCheck: vi.fn(() => recruitCheck),
}));
vi.mock('../../../src/ffxiv/lodestone/poller.ts', () => ({
	lodestoneNewsCheck: vi.fn(() => lodestoneCheck),
}));
vi.mock('../../../src/automations/runner.ts', () => ({
	automationRunCheck: vi.fn(() => automationCheck),
}));
// The tests' database is in memory, which has no backups.
vi.mock('../../../src/core/database.ts', () => ({
	db: { name: 'the database' },
	backupDirectory: vi.fn((): string | null => null),
}));
vi.mock('../../../src/core/backup.ts', () => ({
	dailyBackupCheck: vi.fn(() => backupCheck),
}));
// Off unless .env has both values, as on a local dev bot.
vi.mock('../../../src/core/offsiteBackup.ts', () => ({
	offsiteBackupCheckFromEnv: vi.fn((): unknown => null),
	ownerNotifier: vi.fn(() => notifyOwner),
}));

import readyEvent from '../../../src/core/events/ready.ts';
import { startScheduler } from '../../../src/core/scheduler.ts';
import { dueReminderChecks } from '../../../src/reminders/dueReminders.ts';
import { recruitFollowUpCheck } from '../../../src/ffxiv/recruit/followUps.ts';
import { lodestoneNewsCheck } from '../../../src/ffxiv/lodestone/poller.ts';
import { automationRunCheck } from '../../../src/automations/runner.ts';
import { backupDirectory, db } from '../../../src/core/database.ts';
import { dailyBackupCheck } from '../../../src/core/backup.ts';
import { offsiteBackupCheckFromEnv, ownerNotifier } from '../../../src/core/offsiteBackup.ts';

describe('ready event', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("logs the bot tag and starts the scheduler with the reminders', recruits', Lodestone's and automations' checks", () => {
		const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const client = { user: { tag: 'TestBot#0000' } };

		readyEvent.execute(client as never);

		expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('TestBot#0000'));
		expect(dueReminderChecks).toHaveBeenCalledWith(client);
		expect(recruitFollowUpCheck).toHaveBeenCalledWith(client);
		expect(lodestoneNewsCheck).toHaveBeenCalledWith(client);
		expect(automationRunCheck).toHaveBeenCalledWith(client);
		expect(startScheduler).toHaveBeenCalledWith([...reminderChecks, recruitCheck, lodestoneCheck, automationCheck]);
		expect(dailyBackupCheck).not.toHaveBeenCalled();
		expect(offsiteBackupCheckFromEnv).not.toHaveBeenCalled();
		consoleSpy.mockRestore();
	});

	it('adds the daily backup check when the database is a file', () => {
		vi.mocked(backupDirectory).mockReturnValueOnce('/srv/bot/backups');
		const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

		readyEvent.execute({ user: { tag: 'TestBot#0000' } } as never);

		expect(dailyBackupCheck).toHaveBeenCalledWith(db, '/srv/bot/backups');
		expect(startScheduler).toHaveBeenCalledWith([
			...reminderChecks,
			recruitCheck,
			lodestoneCheck,
			automationCheck,
			backupCheck,
		]);
		consoleSpy.mockRestore();
	});

	it('adds the off-VM backup check after the daily one when .env sets it up, DMing the owner', () => {
		vi.mocked(backupDirectory).mockReturnValueOnce('/srv/bot/backups');
		vi.mocked(offsiteBackupCheckFromEnv).mockReturnValueOnce(offsiteCheck);
		const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const client = { user: { tag: 'TestBot#0000' } };

		readyEvent.execute(client as never);

		expect(ownerNotifier).toHaveBeenCalledWith(client);
		expect(offsiteBackupCheckFromEnv).toHaveBeenCalledWith(process.env, '/srv/bot/backups', notifyOwner);
		expect(startScheduler).toHaveBeenCalledWith([
			...reminderChecks,
			recruitCheck,
			lodestoneCheck,
			automationCheck,
			backupCheck,
			offsiteCheck,
		]);
		consoleSpy.mockRestore();
	});

	it('is configured to run once', () => {
		expect(readyEvent.once).toBe(true);
	});
});
