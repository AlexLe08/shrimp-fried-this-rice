import { MessageFlags, type Attachment } from 'discord.js';
import { importCatalog, MAX_IMPORT_BYTES, type CatalogImport } from '../catalog.ts';
import { MAX_ITEMS_PER_COLLECTION } from '../storage.ts';
import { answer, collectionOption, fileOption, findCollection, type AdminSubcommand } from './helpers.ts';
import { itemCount, shown } from '../messages.ts';
import type { GuildCommandInteraction } from '../../core/types/command.ts';

export const DOWNLOAD_TIMEOUT_MS = 10_000;
const SHOWN_LINES = 5;

// Discord's CDN signs attachment links with a query string that grants
// access to the file: logged without it.
function withoutQuery(url: string): string {
	try {
		const { origin, pathname } = new URL(url);
		return origin + pathname;
	} catch {
		return '(unparsable URL)';
	}
}

function describeFailure(error: unknown): string {
	const cause = (error as { cause?: unknown } | null)?.cause;
	return cause === undefined ? String(error) : `${String(error)} (${String(cause)})`;
}

type Download = { ok: true; text: string } | { ok: false; reply: string };

async function download(attachment: Attachment): Promise<Download> {
	let bytes: ArrayBuffer;
	try {
		const response = await fetch(attachment.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		bytes = await response.arrayBuffer();
	} catch (error) {
		console.error(`Collection import: downloading ${withoutQuery(attachment.url)} failed:`, describeFailure(error));
		return { ok: false, reply: "I couldn't download the file from Discord. Try again in a minute." };
	}
	// The size Discord gave was checked before downloading; this is what came.
	if (bytes.byteLength > MAX_IMPORT_BYTES) return { ok: false, reply: tooLarge() };
	try {
		return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
	} catch {
		// Excel's plain "CSV" is saved in the computer's own encoding, which
		// would turn accented names into garbage rather than fail.
		return {
			ok: false,
			reply: "The file isn't UTF-8 text. In Excel, save it as **CSV UTF-8**; Google Sheets' CSV download already is.",
		};
	}
}

function tooLarge(): string {
	return `The file is over ${MAX_IMPORT_BYTES / 1024} KiB, the most an import takes. Split it in two.`;
}

function lineList(lines: number[]): string {
	const shownLines = lines.slice(0, SHOWN_LINES).join(', ');
	return lines.length > SHOWN_LINES ? `${shownLines} and ${lines.length - SHOWN_LINES} more` : shownLines;
}

export function importSummary(collectionName: string, result: CatalogImport): string {
	const { added, duplicates, overLimit, invalid, invalidLines } = result;
	if (added + duplicates + overLimit + invalid === 0) {
		return 'The file has no items: put one per row, as `name,category`.';
	}
	const lines = [`Added ${itemCount(added)} to ${shown(collectionName)}.`];
	if (duplicates > 0) lines.push(`${itemCount(duplicates)} already there, or repeated in the file, left as they were.`);
	if (overLimit > 0) {
		lines.push(`${itemCount(overLimit)} left out: a collection holds at most ${MAX_ITEMS_PER_COLLECTION}.`);
	}
	if (invalid > 0) {
		lines.push(
			`${invalid} row${invalid === 1 ? '' : 's'} left out for an empty or too long name or category, or a third column (put a name with a comma in double quotes): line${invalidLines.length === 1 ? '' : 's'} ${lineList(invalidLines)}.`,
		);
	}
	return lines.join('\n');
}

async function edit(interaction: GuildCommandInteraction, content: string): Promise<void> {
	await interaction.editReply({ content, allowedMentions: { parse: [] } });
}

export default {
	group: 'item',
	name: 'import',
	build: (subcommand) =>
		subcommand
			.setDescription('Add many items at once from a CSV file: one per row, as name,category.')
			.addStringOption(collectionOption({ required: true }))
			.addAttachmentOption(fileOption),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;
		// Discord's content type is optional, and a spreadsheet's CSV export
		// may come as text/plain: the name and size are what's checked.
		const file = interaction.options.getAttachment('file', true);
		if (!/\.(csv|txt)$/i.test(file.name)) {
			await answer(interaction, 'Send a `.csv` file (or `.txt`): one item per row, as `name,category`.');
			return;
		}
		if (file.size > MAX_IMPORT_BYTES) {
			await answer(interaction, tooLarge());
			return;
		}

		// The download can outlast the 3 s Discord gives the first answer.
		await interaction.deferReply({ flags: MessageFlags.Ephemeral });
		const downloaded = await download(file);
		if (!downloaded.ok) {
			await edit(interaction, downloaded.reply);
			return;
		}
		const result = importCatalog(interaction.guildId, collection.id, downloaded.text);
		await edit(
			interaction,
			result ? importSummary(collection.name, result) : `${shown(collection.name)} was deleted meanwhile.`,
		);
	},
} satisfies AdminSubcommand;
