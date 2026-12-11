// The role changes this bot's automations just made (decision 0028): a member
// update doesn't say who changed a member's roles, so the runner notes each
// change before asking Discord for it, and the update that follows is told
// apart as the bot's. That's what each automation's "this bot's changes"
// checkbox reads, and how a run started by one carries its depth. Other bots'
// changes count as a person's: telling them apart needs the audit log.
// Kept in memory: a change the startup catch-up finds counts as a person's.

/**
 * How long a noted change waits for its member update. Discord's gateway
 * sends it within a second or two; one never sent (a role the member already
 * had) is forgotten after this, so it can't mark a later change.
 */
export const BOT_CHANGE_TTL_MS = 30_000;

const noted = new Map<string, { depth: number; expiresAt: number }>();

function keyOf(guildId: string, userId: string, roleId: string, added: boolean): string {
	return `${guildId}:${userId}:${roleId}:${added ? '+' : '-'}`;
}

function prune(now: number): void {
	for (const [key, change] of noted) {
		if (change.expiresAt <= now) noted.delete(key);
	}
}

/** Notes that a run at `depth` is giving (or taking) the member the role. */
export function noteBotChange(
	guildId: string,
	userId: string,
	roleId: string,
	added: boolean,
	depth: number,
	now: number,
): void {
	prune(now);
	noted.set(keyOf(guildId, userId, roleId, added), { depth, expiresAt: now + BOT_CHANGE_TTL_MS });
}

/**
 * Counts a noted change's 30 s again from now, once Discord has answered: its
 * update follows the answer, which may come long after the note.
 */
export function renewBotChange(guildId: string, userId: string, roleId: string, added: boolean, now: number): void {
	const change = noted.get(keyOf(guildId, userId, roleId, added));
	if (change) change.expiresAt = now + BOT_CHANGE_TTL_MS;
}

/** Forgets a change Discord refused, which no update will follow. */
export function dropBotChange(guildId: string, userId: string, roleId: string, added: boolean): void {
	noted.delete(keyOf(guildId, userId, roleId, added));
}

/**
 * Whether the member's role gained (or lost) was this bot's change: the
 * depth of the run that made it, or null for a person's. Taken once.
 */
export function takeBotChange(
	guildId: string,
	userId: string,
	roleId: string,
	added: boolean,
	now: number,
): number | null {
	prune(now);
	const key = keyOf(guildId, userId, roleId, added);
	const change = noted.get(key);
	if (!change) return null;
	noted.delete(key);
	return change.depth;
}

/** Test-only: forgets every noted change between tests. Not used in application code. */
export function __resetBotChangesForTests(): void {
	noted.clear();
}
