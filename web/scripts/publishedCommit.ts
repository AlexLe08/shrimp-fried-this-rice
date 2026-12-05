// Reads which commit the site was last published from, out of Wrangler's
// JSON, for the deploy job (.github/workflows/ci.yml). Each publish is
// `wrangler deploy --message "commit <sha>"`. Wrangler 4.171 uploads that
// message with the version; Cloudflare's docs say it's applied to the
// deployment too. So the newest deployment's message is read first, and
// failing that, the message of the version it serves, which a rollback in
// Cloudflare's dashboard also leaves pointing at an earlier publish.

const MESSAGE = /^commit ([0-9a-f]{40})$/;

/**
 * The JSON value in Wrangler's output, which may have notes around it (seen:
 * one about the API token). Wrangler prints it indented, so the value's own
 * brackets are the only ones alone on a line.
 */
function jsonIn(output: string): unknown {
	const lines = output.split('\n').map((line) => line.trimEnd());
	const start = lines.findIndex((line) => line === '[' || line === '{');
	const end = Math.max(lines.lastIndexOf(']'), lines.lastIndexOf('}'));
	if (start === -1 || end < start) return undefined;
	try {
		return JSON.parse(lines.slice(start, end + 1).join('\n'));
	} catch {
		return undefined;
	}
}

function commitOf(annotations: unknown): string | null {
	if (typeof annotations !== 'object' || annotations === null) return null;
	const message = (annotations as Record<string, unknown>)['workers/message'];
	return typeof message === 'string' ? (MESSAGE.exec(message)?.[1] ?? null) : null;
}

/**
 * From `wrangler deployments list --json` (oldest first): the commit the newest
 * deployment names; else `version <id>` for the version it serves all traffic
 * with, to read with `wrangler versions view`; else nothing.
 */
export function fromDeployments(output: string): string {
	const list = jsonIn(output);
	if (!Array.isArray(list)) return '';
	const newest: unknown = list.at(-1);
	if (typeof newest !== 'object' || newest === null) return '';
	const { annotations, versions } = newest as { annotations?: unknown; versions?: unknown };
	const commit = commitOf(annotations);
	if (commit) return commit;
	if (!Array.isArray(versions)) return '';
	const live: unknown = versions.find(
		(version: unknown) =>
			typeof version === 'object' && version !== null && (version as { percentage?: unknown }).percentage === 100,
	);
	const id = (live as { version_id?: unknown } | undefined)?.version_id;
	return typeof id === 'string' && /^[\w-]+$/.test(id) ? `version ${id}` : '';
}

/** From `wrangler versions view <id> --json`: the commit its message names, or nothing. */
export function fromVersion(output: string): string {
	const version = jsonIn(output);
	if (typeof version !== 'object' || version === null) return '';
	return commitOf((version as { annotations?: unknown }).annotations) ?? '';
}
