import { askBot, isRecord, type BotAnswer } from './api.ts';

/**
 * Where a reminder stands, as the bot's `reminders/reminderState.ts` works it
 * out for the `/reminder status` embed too. `at` is a time in ms.
 */
export type ReminderState =
	| { kind: 'paused' }
	| { kind: 'disabled' }
	| { kind: 'snoozed'; at: number }
	| { kind: 'due' }
	| { kind: 'scheduled'; at: number };

export interface Reminder {
	label: string;
	/** `name` is null for a channel the bot can't see. */
	channel: { id: string; name: string | null };
	intervalMinutes: number;
	message: string;
	/** The setting, not what Discord gets: see `RemindersPage`. */
	embed: boolean;
	state: ReminderState;
}

/** `GET /api/servers/<id>/reminders` (decision 0038, P3), an admin's to see. */
export interface ServerReminders {
	masterEnabled: boolean;
	reminders: Reminder[];
	/** Per server. */
	max: number;
	/** The bot's clock when it answered, which times are worded from. */
	now: number;
}

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function isState(value: unknown): value is ReminderState {
	if (!isRecord(value)) return false;
	switch (value['kind']) {
		case 'paused':
		case 'disabled':
		case 'due':
			return true;
		case 'snoozed':
		case 'scheduled':
			return isTime(value['at']);
		default:
			return false;
	}
}

function isReminder(value: unknown): value is Reminder {
	if (!isRecord(value)) return false;
	const channel = value['channel'];
	return (
		typeof value['label'] === 'string' &&
		isRecord(channel) &&
		typeof channel['id'] === 'string' &&
		(typeof channel['name'] === 'string' || channel['name'] === null) &&
		typeof value['intervalMinutes'] === 'number' &&
		typeof value['message'] === 'string' &&
		typeof value['embed'] === 'boolean' &&
		isState(value['state'])
	);
}

function isServerReminders(body: unknown): body is ServerReminders {
	if (!isRecord(body)) return false;
	const reminders = body['reminders'];
	return (
		typeof body['masterEnabled'] === 'boolean' &&
		typeof body['max'] === 'number' &&
		isTime(body['now']) &&
		Array.isArray(reminders) &&
		reminders.every(isReminder)
	);
}

export function loadReminders(guildId: string, fetchFn: typeof fetch = fetch): Promise<BotAnswer<ServerReminders>> {
	return askBot(fetchFn, `/api/servers/${guildId}/reminders`, { cache: 'no-store' }, isServerReminders);
}

export function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** An interval as `/reminder` takes it: whole hours in hours, anything else in minutes. */
export function intervalText(minutes: number): string {
	return minutes % 60 === 0 ? plural(minutes / 60, 'hour') : plural(minutes, 'minute');
}

/** How far ahead `at` is from `now`, as the bot's own page worded it. */
export function fromNowText(at: number, now: number): string {
	const minutes = Math.round((at - now) / 60_000);
	if (minutes < 1) return 'in under a minute';
	if (minutes < 120) return `in ${plural(minutes, 'minute')}`;
	if (minutes < 48 * 60) return `in ${plural(Math.round(minutes / 60), 'hour')}`;
	return `in ${plural(Math.round(minutes / (24 * 60)), 'day')}`;
}
