import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBotVersion } from '../../src/core/version.ts';

describe('readBotVersion', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("reads the commit of the project's checkout", () => {
		const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

		expect(readBotVersion()).toBe(head);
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
