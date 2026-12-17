import { useRef, useState, type FormEvent } from 'react';
import { Button, Notice } from './ui.tsx';
import {
	MAX_IMPORT_BYTES,
	catalogProblemText,
	downloadCsv,
	importCsv,
	importSummary,
	type CatalogProblem,
} from './catalog.ts';

type Notice = { kind: 'done'; lines: string[] } | { kind: 'problem'; lines: string[] };

/** What the page does with a downloaded file: the browser's own Save, through a link to it. */
export type SaveFile = (file: Blob, fileName: string) => void;

const saveInBrowser: SaveFile = (file, fileName) => {
	const url = URL.createObjectURL(file);
	const link = document.createElement('a');
	link.href = url;
	link.download = fileName;
	link.click();
	// After the click has started the download, which reads the file first.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/**
 * The Catalog page's spreadsheet (B8g), as `/collectionadmin item import`
 * and `export`: a CSV of items imported, and the collection downloaded
 * without member IDs (decision 0021). The page reads the catalog again after
 * an import (`onChange`).
 */
export function CatalogCsv({
	guildId,
	collectionId,
	fetchFn,
	onChange,
	save = saveInBrowser,
}: {
	guildId: string;
	collectionId: number;
	fetchFn?: typeof fetch;
	onChange: (change: 'changed' | 'signed-out') => void;
	save?: SaveFile;
}) {
	const [file, setFile] = useState<File | null>(null);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);

	const refused = (problem: CatalogProblem) => {
		if (problem === 'signed-out') return onChange('signed-out');
		setNotice({ kind: 'problem', lines: [catalogProblemText(problem)] });
	};

	const runImport = async (event: FormEvent) => {
		event.preventDefault();
		if (!file || busy) return;
		// As the command checks a file: by its name and size, as a spreadsheet's
		// CSV may come typed as anything.
		if (!/\.(csv|txt)$/i.test(file.name)) {
			return setNotice({
				kind: 'problem',
				lines: ['Choose a .csv file (or .txt): one item per row, as name,category.'],
			});
		}
		if (file.size > MAX_IMPORT_BYTES) return refused('too-large');
		setBusy(true);
		setNotice(null);
		const answer = await importCsv(guildId, collectionId, file, fetchFn);
		setBusy(false);
		if (!answer.ok) {
			refused(answer.problem);
			if (answer.problem === 'not-found') onChange('changed');
			return;
		}
		setNotice({ kind: 'done', lines: importSummary(answer.value) });
		setFile(null);
		if (fileInput.current) fileInput.current.value = '';
		onChange('changed');
	};

	const runDownload = async () => {
		if (busy) return;
		setBusy(true);
		setNotice(null);
		const answer = await downloadCsv(guildId, collectionId, fetchFn);
		setBusy(false);
		if (!answer.ok) return refused(answer.problem);
		const { file: csv, fileName, unnamed } = answer.value;
		save(csv, fileName);
		setNotice({
			kind: 'done',
			lines:
				unnamed === 0
					? [`Downloaded ${fileName}.`]
					: [
							`Downloaded ${fileName}. ${unnamed} member${unnamed === 1 ? " wasn't" : "s weren't"} named yet, as Discord hadn't answered: download again in a minute for their names.`,
						],
		});
	};

	return (
		<>
			{notice && (
				<Notice as="section" kind={notice.kind === 'problem' ? 'problem' : undefined} aria-live="polite">
					{notice.lines.map((line) => (
						<p key={line}>{line}</p>
					))}
				</Notice>
			)}
			<p>
				Import items from a CSV file, one per row as <code>name,category</code> (a header row is skipped, and an empty
				category is Other). Items already there are left as they are.
			</p>
			<form onSubmit={(event) => void runImport(event)}>
				<label>
					CSV file{' '}
					<input
						ref={fileInput}
						type="file"
						accept=".csv,.txt,text/csv"
						onChange={(event) => setFile(event.target.files?.[0] ?? null)}
					/>
				</label>
				<Button type="submit" disabled={busy || !file}>
					Import
				</Button>
			</form>
			<p>
				The collection as a spreadsheet: a row per member, with how many items they have, and a column per item. Members
				are named as on the collection's page, without their IDs.
			</p>
			<Button type="button" disabled={busy} onClick={() => void runDownload()}>
				Download CSV
			</Button>
		</>
	);
}
