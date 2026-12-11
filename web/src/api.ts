// Asking the bot's /api for JSON: what every page's requests share. Each
// module names its own answer and the refusals it reads.

export const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null;

/**
 * What any request can come to besides a module's own refusals:
 * - `signed-out`: 401, the session has ended.
 * - `not-found`: 404, which the bot answers alike for a server it isn't in,
 *   one where the viewer lacks the right, and Discord failing (README).
 * - `too-many-requests`: 429, the dashboard's rate limits.
 * - `unreachable`: no answer from the bot (restarting, the tunnel down, or an
 *   error page from Cloudflare rather than the bot's JSON).
 * - `failed`: anything else, an answer the page can't read included.
 */
export type RequestProblem = 'signed-out' | 'not-found' | 'too-many-requests' | 'unreachable' | 'failed';

export type BotAnswer<T, P = never> = { ok: true; value: T } | { ok: false; problem: RequestProblem | P };

/** A refusal's own problem, from its status and JSON body (`{}` if it had none), or undefined for `failed`. */
export type Refusal<P> = (status: number, body: Record<string, unknown>) => P | undefined;

/** A refusal read from its body's `error`, when it's one of `names`, whatever the status. */
export function namedErrors<const P extends string>(names: readonly P[]): Refusal<P> {
	return (_status, body) => {
		const error = body['error'];
		return names.find((name) => name === error);
	};
}

/** A POST of `body` as JSON, which /api's writes take (decision 0019). */
export function postJson(body: unknown, init: RequestInit = {}): RequestInit {
	return { ...init, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

/** Asks the bot: its answer if `isResult` takes it, or the problem. */
export async function askBot<T, P = never>(
	fetchFn: typeof fetch,
	url: string,
	init: RequestInit,
	isResult: (body: unknown) => body is T,
	refusal: Refusal<P> = () => undefined,
): Promise<BotAnswer<T, P>> {
	let response: Response;
	let body: unknown;
	try {
		response = await fetchFn(url, init);
		body = await response.json();
	} catch {
		// Not the bot's JSON: Cloudflare's page while the bot restarts, or no answer at all.
		return { ok: false, problem: 'unreachable' };
	}
	if (response.ok) return isResult(body) ? { ok: true, value: body } : { ok: false, problem: 'failed' };
	if (response.status === 401) return { ok: false, problem: 'signed-out' };
	if (response.status === 404) return { ok: false, problem: 'not-found' };
	if (response.status === 429) return { ok: false, problem: 'too-many-requests' };
	return { ok: false, problem: refusal(response.status, isRecord(body) ? body : {}) ?? 'failed' };
}
