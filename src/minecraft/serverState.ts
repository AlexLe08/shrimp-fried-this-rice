import { isPlayerName } from './bridge/settings.ts';

// A Minecraft server's state as its helper reports it (decision 0015): the
// whole state each time, so a lost report is corrected by the next. Kept in
// memory only, with the helper's session (helperHub.ts), never in bot.db.

export interface ServerState {
	/** null: the helper can't tell yet (no start or stop in what it has read). */
	up: boolean | null;
	/** The players on, as their names are logged, each once. */
	players: string[];
}

/** The report as sent, or null if it isn't one. */
export function readStateReport(message: unknown): ServerState | null {
	if (typeof message !== 'object' || message === null) return null;
	const { up, players } = message as Record<string, unknown>;
	if (up !== true && up !== false && up !== null) return null;
	if (!Array.isArray(players) || !players.every(isPlayerName)) return null;
	// Minecraft names don't depend on case. The body limit (16 KiB) bounds how
	// many there can be.
	const seen = new Set<string>();
	const unique = players.filter((name) => {
		const key = name.toLowerCase();
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	// A server that's down has nobody on, whatever was sent.
	return { up, players: up === false ? [] : unique };
}
