import { describe, expect, it } from 'vitest';
import { fromDeployments, fromVersion } from '../scripts/publishedCommit.ts';

const A = '1'.repeat(40);
const B = '0123456789abcdef0123456789abcdef01234567';

// As Wrangler prints it: indented, with a note before.
const printed = (value: unknown) =>
	`\n📎 It looks like you are authenticating Wrangler via a custom API token [note]\n\n${JSON.stringify(value, null, 2)}\n`;

const deployment = (message: string | undefined, versionId = 'v-1') => ({
	id: 'd',
	created_on: '2026-12-05T00:00:00Z',
	annotations: message === undefined ? {} : { 'workers/message': message },
	versions: [{ version_id: versionId, percentage: 100 }],
});

describe('fromDeployments', () => {
	it("reads the newest deployment's commit", () => {
		expect(fromDeployments(printed([deployment(`commit ${A}`), deployment(`commit ${B}`)]))).toBe(B);
	});

	it('names the version it serves when its message names no commit', () => {
		expect(fromDeployments(printed([deployment(`commit ${A}`), deployment('Rollback', 'abc-123')]))).toBe(
			'version abc-123',
		);
		expect(fromDeployments(printed([deployment(undefined, 'abc-123')]))).toBe('version abc-123');
	});

	it('names no version split between several', () => {
		const split = {
			...deployment(undefined),
			versions: [
				{ version_id: 'a', percentage: 50 },
				{ version_id: 'b', percentage: 50 },
			],
		};

		expect(fromDeployments(printed([split]))).toBe('');
	});

	it('reads nothing from no deployments, or output that is not the list', () => {
		expect(fromDeployments('[]')).toBe('');
		expect(fromDeployments('Getting User settings...\n')).toBe('');
		expect(fromDeployments(printed({ not: 'a list' }))).toBe('');
	});

	it('ignores a message that is not exactly a commit', () => {
		expect(fromDeployments(printed([deployment(`commit ${B} and more`, 'v-2')]))).toBe('version v-2');
	});
});

describe('fromVersion', () => {
	it("reads the version's commit", () => {
		expect(fromVersion(printed({ id: 'v', annotations: { 'workers/message': `commit ${A}` } }))).toBe(A);
	});

	it('reads nothing from a version without one', () => {
		expect(fromVersion(printed({ id: 'v', annotations: { 'workers/message': 'by hand' } }))).toBe('');
		expect(fromVersion(printed({ id: 'v' }))).toBe('');
		expect(fromVersion('garbage')).toBe('');
	});
});
