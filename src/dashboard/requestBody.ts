import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';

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

/** A route's body limit, answered as /app reads it: 413 `too-large`. */
export function jsonLimit(maxBytes: number): MiddlewareHandler {
	return bodyLimit({ maxSize: maxBytes, onError: (c) => c.json({ error: 'too-large' }, 413) });
}

/** A numeric id from the path, bounded so a long run of digits can't become an imprecise number. */
export function idParam(c: Context, name: string): number | null {
	const id = c.req.param(name) ?? '';
	return /^\d{1,15}$/.test(id) ? Number(id) : null;
}
