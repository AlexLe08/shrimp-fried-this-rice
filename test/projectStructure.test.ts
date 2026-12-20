import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

// The README's Project Structure is the map of the code (AGENTS.md), kept by
// hand; a file left out of it, or put under the wrong folder, was the
// reviewer's most frequent docs finding (P6, P8, C1). These folders are
// mapped file by file; web/test/ (summed up), web/'s config files and the
// rest are listed as the README chooses, but whatever it lists must exist.
const MAPPED = ['src/', 'test/', 'web/src/'];

const root = path.resolve(import.meta.dirname, '..');

interface Tree {
	/** Every file the tree names, by its path from the repository's root. */
	files: Set<string>;
	/** Every folder it names, `/` last. */
	folders: Set<string>;
	/** Folders named with nothing under them: the README sums them up, so their files needn't be listed. */
	summed: Set<string>;
	/**
	 * Folders whose comment says "one file per …": their own files needn't be
	 * listed, so a new shared file there (a second helpers file) goes unchecked,
	 * the cost of not listing every subcommand.
	 */
	perFile: Set<string>;
	/** Lines the tree can't be read from, kept for a test to name rather than failing the file's collection. */
	problems: string[];
}

// Each line is an indented name (two spaces a level, `/` last for a folder),
// then its comment. A name may hold a `/` itself (`public/_headers`).
function readTree(readme: string): Tree {
	const section = readme.slice(readme.indexOf('## Project Structure'));
	const start = section.indexOf('```\n') + 4;
	const block = section.slice(start, section.indexOf('\n```', start));
	const tree: Tree = { files: new Set(), folders: new Set(), summed: new Set(), perFile: new Set(), problems: [] };
	let parents: string[] = [];
	let open: { folder: string; depth: number } | undefined;
	for (const line of block.split('\n')) {
		if (!line.trim()) continue;
		const indent = line.length - line.trimStart().length;
		const depth = Math.floor(indent / 2);
		if (indent % 2) tree.problems.push(`odd indent: ${line}`);
		if (depth > parents.length) tree.problems.push(`deeper than its folder: ${line}`);
		parents = parents.slice(0, depth);
		const name = line.trim().split(/\s+/)[0] ?? '';
		const full = parents.join('') + name;
		if (open && depth <= open.depth) tree.summed.add(open.folder);
		open = undefined;
		if (name.endsWith('/')) {
			parents.push(name);
			tree.folders.add(full);
			open = { folder: full, depth };
			if (/#\s*one file per\b/.test(line)) tree.perFile.add(full);
		} else {
			tree.files.add(full);
		}
	}
	if (open) tree.summed.add(open.folder);
	return tree;
}

function filesIn(folder: string): string[] {
	return readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
		.map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
}

describe("the README's Project Structure", () => {
	const tree = readTree(readFileSync(path.join(root, 'README.md'), 'utf8'));
	const listed = (file: string) =>
		tree.files.has(file) ||
		tree.perFile.has(file.slice(0, file.lastIndexOf('/') + 1)) ||
		[...tree.summed].some((folder) => file.startsWith(folder));

	it('reads the tree', () => {
		expect(tree.problems).toEqual([]);
		expect(tree.files.size).toBeGreaterThan(100);
		for (const folder of MAPPED) {
			expect(tree.folders).toContain(folder);
			// One summed up would pass every file under it.
			expect(tree.summed).not.toContain(folder);
		}
	});

	it.each(MAPPED)('lists every file in %s, under its own folder', (folder) => {
		expect(filesIn(folder).filter((file) => !listed(file))).toEqual([]);
	});

	it('names only files and folders that exist', () => {
		const missing = [...tree.files, ...tree.folders].filter((entry) => !existsSync(path.join(root, entry)));
		expect(missing).toEqual([]);
	});
});
