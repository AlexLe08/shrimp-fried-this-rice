import {
	ActionRowBuilder,
	ModalBuilder,
	RESTJSONErrorCodes,
	TextInputBuilder,
	TextInputStyle,
	type Guild,
	type ModalSubmitInteraction,
} from 'discord.js';
import { discordRefusalCode, fitTo } from '../../core/discord.ts';
import { isTimeZone, parseZonedTime } from '../../core/zonedTime.ts';
import { EVENT_NAME_MAX } from './postEvent.ts';
import type { Locale } from './source.ts';

// What Create event (C4) and Fix times (C5b) share: the form whose times a
// member types, in the post's own time zone, reading it, and asking Discord
// whether a post's event is still there.

const FIELD = { name: 'name', start: 'start', end: 'end', zone: 'zone' } as const;

// Each region's posts give their times in this zone (NA's in Pacific time,
// EU's in UK time, and so on), so the form starts with it and a moderator
// can copy the times as written.
export const POST_TIME_ZONES: Record<Locale, string> = {
	na: 'America/Los_Angeles',
	eu: 'Europe/London',
	fr: 'Europe/Paris',
	de: 'Europe/Berlin',
	jp: 'Asia/Tokyo',
};

// Many announcements give only a start (a season "begins"); Discord needs an
// end for an event outside a channel, so it lasts an hour, as the event says.
export const DEFAULT_LENGTH_MS = 60 * 60_000;
// Far enough for a season announced months ahead, near enough to catch a
// year typed wrong.
const MAX_AHEAD_MS = 366 * 24 * 60 * 60_000;

/**
 * Whether Discord still has the event, asked of Discord and not
 * discord.js's cache: a deletion the gateway missed would leave the cache
 * answering for a dead event until a restart (decision 0040). `unknown`
 * when Discord didn't say (another refusal, no answer within `waitMs`, or
 * no cached guild to ask through); each caller decides what that means.
 */
export async function askEventExists(
	guild: Guild | null,
	eventId: string,
	waitMs?: number,
): Promise<'there' | 'gone' | 'unknown'> {
	if (!guild) return 'unknown';
	const asked = guild.scheduledEvents.fetch({ guildScheduledEvent: eventId, force: true, withUserCount: false }).then(
		() => 'there' as const,
		(error: unknown) =>
			discordRefusalCode(error) === RESTJSONErrorCodes.UnknownGuildScheduledEvent
				? ('gone' as const)
				: ('unknown' as const),
	);
	if (waitMs === undefined) return asked;
	let timer: NodeJS.Timeout | undefined;
	const answer = await Promise.race([
		asked,
		new Promise<'unknown'>((resolve) => {
			timer = setTimeout(() => resolve('unknown'), waitMs);
			timer.unref();
		}),
	]);
	clearTimeout(timer);
	return answer;
}

// The times are typed: Discord's forms have no date picker. Create event's
// opens with the post's title and zone; Fix times's with the event as it is.
export function eventForm(
	customId: string,
	title: string,
	values: { name?: string; zone: string; start?: string; end?: string },
): ModalBuilder {
	const input = (id: string, label: string, required: boolean, value: string | undefined, placeholder: string) => {
		const field = new TextInputBuilder()
			.setCustomId(id)
			.setLabel(label)
			.setStyle(TextInputStyle.Short)
			.setRequired(required);
		if (placeholder) field.setPlaceholder(placeholder);
		return new ActionRowBuilder<TextInputBuilder>().addComponents(value ? field.setValue(value) : field);
	};
	// Fix times has no name: it changes only what the bot read.
	const name =
		values.name === undefined
			? []
			: [
					new ActionRowBuilder<TextInputBuilder>().addComponents(
						new TextInputBuilder()
							.setCustomId(FIELD.name)
							.setLabel('Name')
							.setStyle(TextInputStyle.Short)
							.setRequired(true)
							.setMaxLength(EVENT_NAME_MAX)
							.setValue(fitTo(values.name, EVENT_NAME_MAX)),
					),
				];
	return new ModalBuilder()
		.setCustomId(customId)
		.setTitle(title)
		.addComponents(
			...name,
			input(FIELD.start, 'Starts (YYYY-MM-DD HH:MM, 24-hour)', true, values.start, '2026-12-17 01:00'),
			input(FIELD.end, 'Ends (blank: an hour after it starts)', false, values.end, '2027-01-06 23:59'),
			input(FIELD.zone, "In the time zone (the post's own to start)", true, values.zone, ''),
		);
}

export interface EventTimes {
	name: string;
	start: number;
	end: number;
	/** No end was typed: the event lasts an hour. */
	endDefaulted: boolean;
}

/** The form's values as times, or what's wrong with them, one line each. Pure, for the tests. */
export function readEventForm(
	fields: { name: string; start: string; end: string; zone: string },
	now: number,
): EventTimes | string[] {
	const problems: string[] = [];
	const name = fields.name.trim();
	if (name.length === 0) problems.push('Give the event a name.');
	const zone = fields.zone.trim();
	if (!isTimeZone(zone)) {
		problems.push(`"${zone}" isn't a time zone the bot knows: use one like America/Los_Angeles, Europe/London or UTC.`);
		return problems;
	}
	const start = parseZonedTime(fields.start, zone);
	const endText = fields.end.trim();
	const end = endText === '' ? null : parseZonedTime(endText, zone);
	if (start === null)
		problems.push(`"${fields.start.trim()}" isn't a start the bot can read: write it like 2026-12-17 01:00.`);
	else if (start <= now) problems.push('That start has passed.');
	else if (start > now + MAX_AHEAD_MS) problems.push('That start is more than a year away: check the year.');
	if (endText !== '' && end === null)
		problems.push(`"${endText}" isn't an end the bot can read: write it like 2026-12-17 01:00, or leave it blank.`);
	else if (start !== null && end !== null && end <= start) problems.push('The end must come after the start.');
	if (problems.length > 0 || start === null) return problems;
	return { name, start, end: end ?? start + DEFAULT_LENGTH_MS, endDefaulted: end === null };
}

/** The form's times; `name` stands in for a form without the field (Fix times's). */
export function formTimes(interaction: ModalSubmitInteraction, name?: string): EventTimes | string[] {
	const field = (id: string) => interaction.fields.getTextInputValue(id);
	return readEventForm(
		{ name: name ?? field(FIELD.name), start: field(FIELD.start), end: field(FIELD.end), zone: field(FIELD.zone) },
		Date.now(),
	);
}
