import type { LogLevel } from './formats.ts';
import type { LogEntry } from './parseLine.ts';

export type AlertKind = 'error' | 'bind-failed' | 'lag' | 'crash';

/** Which of the game's three advancement frames: the chat line differs for each. */
export type AdvancementKind = 'task' | 'challenge' | 'goal';

export type BridgeEvent =
	| { type: 'started'; seconds: number }
	| { type: 'stopping' }
	| { type: 'joined'; player: string }
	| { type: 'left'; player: string }
	| { type: 'chat'; player: string; text: string }
	/**
	 * `/say`: an operator's announcement. `player` is null when the server
	 * itself said it (its console, RCON or a command block).
	 */
	| { type: 'say'; player: string | null; text: string }
	/** `/me`: an action in the third person, `* Steve waves`; `player` null as for `say`. */
	| { type: 'emote'; player: string | null; text: string }
	| { type: 'advancement'; player: string; kind: AdvancementKind; title: string }
	/**
	 * A player's death, as the game broadcast it: the whole line is posted,
	 * as one names the killer first. `player` is who died, for the bridge to
	 * check they're online.
	 */
	| { type: 'death'; player: string; text: string }
	/** A mob with a custom name dying (a pet, a name-tagged villager): logged, never broadcast to everyone. */
	| { type: 'named-death'; text: string }
	/**
	 * A chat line starting `!link`: a player linking their account from the
	 * game (decision 0007). `code` only when the text is exactly `!link`
	 * and six digits; a malformed one is still a `link`, so a paired bridge
	 * keeps a mistyped code out of Discord too.
	 */
	| { type: 'link'; player: string; text: string; code: string | null }
	/** Logged as a player logs in, before the join line; never posted, it picks their skin. */
	| { type: 'uuid'; player: string; uuid: string }
	| {
			type: 'alert';
			kind: AlertKind;
			level: LogLevel;
			message: string;
			details: string[];
			/** A crash report's file name, shown with the alert but not part of what makes two alerts the same. */
			file?: string;
	  };

/**
 * Messages that are never an alert, whatever their level: routine anti-cheat
 * kicks a server owner can do nothing about. A config's `ignorePatterns`
 * add to this list.
 */
export const DEFAULT_IGNORE: readonly RegExp[] = [
	/was kicked for floating too long/,
	/moved too quickly!/,
	/moved wrongly!/,
];

export interface ClassifyOptions {
	ignore: readonly RegExp[];
}

// Vanilla usernames: letters, digits and underscores, at most 16 characters.
// Strict on purpose: the name becomes the Discord sender of a chat line.
const NAME = '[A-Za-z0-9_]{1,16}';
const PLAYER = `(${NAME})`;

const STARTED = /^Done \((\d+(?:\.\d+)?)s\)! For help, type "help"$/;
// 26.3 prefixes join, leave and death lines with `System chat: `; older
// versions don't, so both are accepted.
// A player who changed their name since their last visit joins as `Alex
// (formerly known as Bob)` (as recalled from the game's wording, not yet seen
// in a real log), which would otherwise be read as a death below.
const JOINED = new RegExp(`^(?:System chat: )?${PLAYER}(?: \\(formerly known as ${PLAYER}\\))? joined the game$`);
const LEFT = new RegExp(`^(?:System chat: )?${PLAYER} left the game$`);
// Anchored at the start, so a player typing `<Admin> hi` is still themselves
// sending the text `<Admin> hi`. `[Not Secure]` marks a message without a
// chat signature.
const CHAT = new RegExp(`^(?:\\[Not Secure\\] )?<${PLAYER}> (.*)$`);
// Any case, so a paired bridge keeps a mis-capitalised code out of Discord
// too; the code itself must be exact.
const LINK = /^!link(?: |$)/i;
const LINK_CODE = /^!link (\d{6})$/;
// `/say` shows its sender in square brackets, `/me` after an asterisk, both
// signed like chat. The sender must be a name (or `@`, a command block's), so
// bracketed command output such as `[Steve: Gave 1 [Diamond] to Steve]`
// never reads as one. Only operators can `/say`; anyone can `/me`, and
// anchoring keeps it their own name. Never with `System chat: `: they're
// logged as chat is, and a relayed Discord line (`[Discord] Alice: hi`),
// were a version to log it as system chat, must not read as a `/say`
// (toMinecraft.ts). As recalled from the game's wording, not yet seen in a
// real log.
const SAY = new RegExp(`^(?:\\[Not Secure\\] )?\\[(${NAME}|@)\\] (.+)$`);
const EMOTE = new RegExp(`^(?:\\[Not Secure\\] )?\\* (${NAME}|@) (.+)$`);
// A team message (`/teammsg`, open to anyone) shows as `[Team] <Steve> text`:
// were it logged, it would pass for an announcement by the team.
const TEAM_MESSAGE = new RegExp(`^<${NAME}> `);
// The console says `Server`, RCON `Rcon` and a command block `@`. A player
// who chose one of these names is shown as the server, which is all their
// announcement could pass for anyway.
const SERVER_SENDERS = new Set(['Server', 'Rcon', '@']);
const speaker = (sender: string) => (SERVER_SENDERS.has(sender) ? null : sender);

/** Whether text is a `!link` attempt, which a paired bridge never posts, however it reached the log. */
export function isLinkCommand(text: string): boolean {
	return LINK.test(text);
}
const ADVANCEMENT_KIND: Record<string, AdvancementKind> = {
	'made the advancement': 'task',
	'completed the challenge': 'challenge',
	'reached the goal': 'goal',
};
// The title comes in square brackets, as the game shows it in chat (with a
// tooltip). Older versions log it without `System chat: `, and the wording is
// specific enough to accept both.
const ADVANCEMENT = new RegExp(
	`^(?:System chat: )?${PLAYER} has (made the advancement|completed the challenge|reached the goal) \\[(.+)\\]$`,
);
// Any other system line that starts with a player's name is a death: there
// are about 80 death messages and updates add more, so they aren't listed
// (the owner's call, 2026-12-02). Joins, leaves and advancements are matched
// first. Only with 26.3's prefix: without it, lines such as `Alex lost
// connection: Disconnected` would match too. Players' and RCON's command
// output is logged in brackets (`[Rcon: …]`), but replies to commands typed
// in the server's console aren't (`System chat: There are 0 of a max of 12
// players online:`, seen on the owner's 26.3 server on 2026-12-03), so they
// match here too: the bridge posts a death only for a player who is online.
const DEATH = new RegExp(`^System chat: (${PLAYER} .+)$`);
// The one death message minecraft.wiki lists with the killer first
// (2026-12-03), a mob's or a player's name, which may hold spaces.
const DEATH_KILLER_FIRST = new RegExp(`^System chat: (.+ showed ${PLAYER} that not just the floor is lava.*)$`);
// Vanilla logs the death of any mob with a custom name, and of every
// villager (minecraft.wiki's Death messages, 2026-12-02), in lines not
// broadcast to everyone (a pet's owner alone sees its death). Unnamed villagers aren't posted (the owner's call): their
// line (`Villager … died, message: …`) is left alone, and a named one is
// expected to get this line as well. Both formats are from vanilla's code
// as recalled, not yet seen in a real log. The entity's description before
// `died:` holds its type, name and position, in brackets; only the message
// is posted. The first `] died: ` ends it, so a name with ` died: ` in it
// doesn't cut the message short (one with `] died: ` still would).
const NAMED_DEATH = /^Named entity .+?\] died: (.+)$/;
// From the User Authenticator thread: the account's UUID, version 4 for a
// Mojang account, version 3 on an offline-mode server.
const UUID_OF = new RegExp(
	`^UUID of player ${PLAYER} is ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`,
	'i',
);
const BIND_FAILED = /FAILED TO BIND TO PORT/;
const LAG = /^Can't keep up! Is the server overloaded\?/;

/**
 * What a log entry means for Discord, or null for nothing. Pure: the rules
 * that depend on what came before (lag that repeats, duplicates) are in
 * `alertGate.ts`.
 */
export function classify(entry: LogEntry, options: ClassifyOptions): BridgeEvent | null {
	const { level, message } = entry;

	if (level === 'INFO') {
		const started = STARTED.exec(message);
		if (started) return { type: 'started', seconds: Number(started[1]) };
		if (message === 'Stopping server') return { type: 'stopping' };
		const joined = JOINED.exec(message);
		if (joined) return { type: 'joined', player: joined[1]! };
		const left = LEFT.exec(message);
		if (left) return { type: 'left', player: left[1]! };
		const chat = CHAT.exec(message);
		if (chat) {
			const player = chat[1]!;
			const text = chat[2]!;
			if (LINK.test(text)) return { type: 'link', player, text, code: LINK_CODE.exec(text)?.[1] ?? null };
			return { type: 'chat', player, text };
		}
		const say = SAY.exec(message);
		if (say) return TEAM_MESSAGE.test(say[2]!) ? null : { type: 'say', player: speaker(say[1]!), text: say[2]! };
		const emote = EMOTE.exec(message);
		if (emote) return { type: 'emote', player: speaker(emote[1]!), text: emote[2]! };
		const advancement = ADVANCEMENT.exec(message);
		if (advancement) {
			const [, player, wording, title] = advancement;
			return { type: 'advancement', player: player!, kind: ADVANCEMENT_KIND[wording!]!, title: title! };
		}
		const killerFirst = DEATH_KILLER_FIRST.exec(message);
		if (killerFirst) return { type: 'death', player: killerFirst[2]!, text: killerFirst[1]! };
		const death = DEATH.exec(message);
		if (death) return { type: 'death', player: death[2]!, text: death[1]! };
		const namedDeath = NAMED_DEATH.exec(message);
		if (namedDeath) return { type: 'named-death', text: namedDeath[1]! };
		const uuid = UUID_OF.exec(message);
		if (uuid) return { type: 'uuid', player: uuid[1]!, uuid: uuid[2]! };
		return null;
	}

	if (options.ignore.some((pattern) => pattern.test(message))) return null;

	if (level === 'WARN') {
		// Vanilla logs a port already in use at WARN, though the server can't come up.
		if (BIND_FAILED.test(message)) return alert('bind-failed', entry);
		if (LAG.test(message)) return alert('lag', entry);
		return null;
	}

	if (level === 'ERROR' || level === 'FATAL') return alert('error', entry);
	return null;
}

function alert(kind: AlertKind, entry: LogEntry): BridgeEvent {
	return { type: 'alert', kind, level: entry.level, message: entry.message, details: entry.details };
}
