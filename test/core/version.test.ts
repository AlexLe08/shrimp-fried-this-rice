import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBotVersion } from '../../src/core/version.ts';

/** A scratch checkout; commit(files) commits them and returns the commit. */
function scratchRepo() {
	const dir = mkdtempSync(path.join(tmpdir(), 'bot-version-'));
	const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
	git('init', '-q');
	git('config', 'user.email', 'test@example.com');
	git('config', 'user.name', 'Test');
	mkdirSync(path.join(dir, 'src'));
	mkdirSync(path.join(dir, 'web'));
	const commit = (files: Record<string, string>) => {
		for (const [file, content] of Object.entries(files)) writeFileSync(path.join(dir, file), content);
		git('add', '.');
		git('commit', '-q', '-m', 'change');
		return git('rev-parse', 'HEAD');
	};
	return { dir, commit, remove: () => rmSync(dir, { recursive: true }) };
}

describe('readBotVersion', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('is the last commit that changed something outside web/', () => {
		const repo = scratchRepo();
		try {
			const bot = repo.commit({ 'src/index.ts': '1', 'web/App.tsx': '1' });
			repo.commit({ 'web/App.tsx': '2' });

			expect(readBotVersion(repo.dir)).toBe(bot);

			const next = repo.commit({ 'src/index.ts': '2' });

			expect(readBotVersion(repo.dir)).toBe(next);
		} finally {
			repo.remove();
		}
	});

	it('skips commits that changed only Markdown, the deploy restarting on neither', () => {
		const repo = scratchRepo();
		try {
			mkdirSync(path.join(repo.dir, 'docs'));
			const bot = repo.commit({ 'src/index.ts': '1' });
			repo.commit({ 'README.md': 'a', 'docs/plan.md': 'a', 'src/notes.md': 'a' });

			expect(readBotVersion(repo.dir)).toBe(bot);
		} finally {
			repo.remove();
		}
	});

	it("reads the project's own checkout by default", () => {
		expect(readBotVersion()).toMatch(/^[0-9a-f]{40}$/);
	});

	it('is null, logged, outside a git checkout', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const outside = mkdtempSync(path.join(tmpdir(), 'not-a-checkout-'));
		try {
			expect(readBotVersion(outside)).toBeNull();
			expect(warn).toHaveBeenCalledOnce();
		} finally {
			rmSync(outside, { recursive: true });
		}
	});
});
