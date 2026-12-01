import { isMojangUuid } from './avatars.ts';
import type { PictureLookup } from './botClient.ts';

// Linked players' own pictures (decision 0007; the plan's A8, "Which picture
// a player gets"), once paired. The bot holds the links, so the helper asks it
// when a player logs in (src/minecraft/linkedPictures.ts) and keeps the answer
// in memory only: never in mcbridge.settings.json, as links stay on the VM, so
// while the bot is away a linked player gets the bridge's picture. An answer
// holds only for the UUID it was asked with, so a name that changes hands
// doesn't carry someone else's picture.

/**
 * How long an answer is used before the player's next chat asks again. The
 * bot says when a link changes, but a message missed (the helper was away
 * longer than the bot holds it) or a Discord picture changed would otherwise
 * last until the player logs in again.
 */
export const LINKED_PICTURE_TTL_MS = 60 * 60_000;
/** After no answer, the least time before a chat asks again, so a bot that's down isn't asked at every line. */
export const RETRY_AFTER_MS = 60_000;

export interface LinkedPicturesOptions {
	/** botClient.ts's lookUpPicture. */
	lookUp(join: { player: string; uuid: string }): Promise<PictureLookup>;
	now?: () => number;
	log?: (message: string) => void;
}

export interface LinkedPictures {
	/** The player logged in with this UUID: asks the bot now, so their first chat has the picture. */
	loggedIn(player: string, uuid: string): void;
	/**
	 * The player's linked picture for a chat line, or undefined for the
	 * bridge's own. Asks again if the answer is due (a player on since before
	 * the helper started, or an answer an hour old), keeping the last one
	 * meanwhile.
	 */
	forChat(player: string, uuid: string | undefined): string | undefined;
	/** The bot says the name's link changed: forget the answer, and ask again if the player's UUID is known. */
	changed(player: string, uuid: string | undefined): void;
	/** A new run of the server: UUIDs may mean something else now. */
	clear(): void;
}

interface Asked {
	uuid: string;
	url: string | null;
	at: number;
}

interface NameState {
	answer?: Asked;
	/** The ask under way, which only its own answer may end. */
	asking?: { uuid: string };
	failedAt?: number;
}

export function createLinkedPictures(options: LinkedPicturesOptions): LinkedPictures {
	const now = options.now ?? Date.now;
	const log = options.log ?? ((message: string) => console.error(`[mcbridge] ${message}`));
	// By lowercased name. A state is replaced, never reset, when it's
	// forgotten, so an answer arriving for a forgotten one is dropped.
	const states = new Map<string, NameState>();

	function ask(player: string, uuid: string): void {
		const key = player.toLowerCase();
		let state = states.get(key);
		if (state?.asking?.uuid === uuid) return;
		if (!state) {
			state = {};
			states.set(key, state);
		}
		const asking = { uuid };
		state.asking = asking;
		const current = state;
		void options
			.lookUp({ player, uuid })
			.catch((error: unknown): PictureLookup => {
				// Never an unhandled rejection: that would end the helper.
				log(`asking for ${player}'s picture failed: ${String(error)}`);
				return { kind: 'no-answer' };
			})
			.then((lookup) => {
				if (states.get(key) !== current || current.asking !== asking) return;
				delete current.asking;
				if (lookup.kind === 'answered') {
					current.answer = { uuid, url: lookup.url, at: now() };
					delete current.failedAt;
				} else {
					current.failedAt = now();
				}
			});
	}

	return {
		loggedIn(player, uuid) {
			// Only a Mojang account can be linked; the bot would answer null.
			if (isMojangUuid(uuid)) ask(player, uuid);
		},
		forChat(player, uuid) {
			if (uuid === undefined || !isMojangUuid(uuid)) return undefined;
			const state = states.get(player.toLowerCase());
			const answer = state?.answer?.uuid === uuid ? state.answer : undefined;
			const time = now();
			const due = !answer || time - answer.at >= LINKED_PICTURE_TTL_MS;
			const waiting = state?.failedAt !== undefined && time - state.failedAt < RETRY_AFTER_MS;
			if (due && !waiting && state?.asking?.uuid !== uuid) ask(player, uuid);
			return answer?.url ?? undefined;
		},
		changed(player, uuid) {
			states.delete(player.toLowerCase());
			if (uuid !== undefined && isMojangUuid(uuid)) ask(player, uuid);
		},
		clear() {
			states.clear();
		},
	};
}
