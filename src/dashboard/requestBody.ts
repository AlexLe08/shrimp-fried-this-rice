import type { Context } from 'hono';

// Reading /api's JSON request bodies, for every area's routes and readers.

/**
 * The body, read before Discord is asked: undefined if it wasn't sent as
 * JSON, null if it doesn't parse. /api's writes take only JSON (the CSV
 * import aside), which a page elsewhere can't send without the browser
 * asking first.
 */
export async function jsonBody(c: Context): Promise<unknown> {
	return c.req.header('content-type')?.startsWith('application/json')
		? await c.req.json().catch(() => null)
		: undefined;
}

/** The answer to a write whose body wasn't sent as JSON. */
export function notJson(c: Context) {
	return c.json({ error: 'unsupported-content-type' }, 415);
}

/**
 * A body's fields, none if it isn't an object, so that each reader's own
 * checks refuse it.
 */
export function fieldsOf(body: unknown): Record<string, unknown> {
	return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
}

/** A switch as a page sends it, `{ enabled }` (an automation's, the server's reminders'), or null. */
export function readEnabled(body: unknown): boolean | null {
	const { enabled } = fieldsOf(body);
	return typeof enabled === 'boolean' ? enabled : null;
}
