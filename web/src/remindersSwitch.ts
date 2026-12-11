import { askBot, isRecord, postJson } from './api.ts';

/**
 * All of a server's reminders on or off, as `/reminder master` (decision
 * 0030): `GET /api/servers/<id>/settings/reminders`, an admin's to see.
 */
export interface RemindersSwitch {
	enabled: boolean;
}

/**
 * Why a load or save didn't work:
 * - `signed-out`: 401.
 * - `not-found`: 404, as for the settings (no longer an admin, or Discord failing).
 * - `too-many-requests`: 429.
 * - `unreachable`: no answer from the bot, or not its JSON.
 * - `failed`: anything else.
 */
export type RemindersSwitchProblem = 'signed-out' | 'not-found' | 'too-many-requests' | 'unreachable' | 'failed';

export type RemindersSwitchAnswer =
	{ ok: true; setting: RemindersSwitch } | { ok: false; problem: RemindersSwitchProblem };

export function remindersSwitchUrl(guildId: string): string {
	return `/api/servers/${guildId}/settings/reminders`;
}

export function loadRemindersSwitch(guildId: string, fetchFn: typeof fetch = fetch): Promise<RemindersSwitchAnswer> {
	return ask(fetchFn, remindersSwitchUrl(guildId), { cache: 'no-store' });
}

export function saveRemindersSwitch(
	guildId: string,
	enabled: boolean,
	fetchFn: typeof fetch = fetch,
): Promise<RemindersSwitchAnswer> {
	return ask(fetchFn, remindersSwitchUrl(guildId), postJson({ enabled }));
}

async function ask(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<RemindersSwitchAnswer> {
	const answer = await askBot(fetchFn, url, init, isRemindersSwitch);
	return answer.ok ? { ok: true, setting: answer.value } : answer;
}

function isRemindersSwitch(body: unknown): body is RemindersSwitch {
	return isRecord(body) && typeof body['enabled'] === 'boolean';
}
