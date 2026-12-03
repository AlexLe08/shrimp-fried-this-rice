// Checks the helper and the bot share for what passes between them. In the
// helper's folder, and importing nothing: the helper runs with no npm install,
// so it can't import the bot's modules, while the bot can import these.

/** A JSON object: not null, and not an array. */
export function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Minecraft's rule for a name: nothing that could end a command's target and
// start another argument.
const PLAYER_NAME = /^[A-Za-z0-9_]{1,16}$/;

/** A Minecraft player's name: the helper takes pictures and builds commands for it, and the bot checks with it too. */
export function isPlayerName(value: unknown): value is string {
	return typeof value === 'string' && PLAYER_NAME.test(value);
}

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The UUID in the log's own form, lowercase with dashes, or null if it isn't
 * one. A link is compared with a login's UUID as a string, so one account
 * written two ways would count as two.
 */
export function canonicalUuid(value: string): string | null {
	const lower = value.toLowerCase();
	return CANONICAL_UUID.test(lower) ? lower : null;
}
