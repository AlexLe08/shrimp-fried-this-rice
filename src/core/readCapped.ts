// An outside service's answer read as text, up to a size: `response.text()`
// keeps whatever arrives, so a source gone wrong (or hostile) could fill the
// bot's memory and stall its one event loop parsing it (decision 0036). The
// body is read as it streams and dropped once it passes the cap.

/** The answer was larger than the reader allows. */
export class TooLargeError extends Error {
	readonly maxBytes: number;
	constructor(maxBytes: number) {
		super(`the answer is larger than ${maxBytes} bytes`);
		this.maxBytes = maxBytes;
	}
}

/**
 * The response's body as UTF-8 text, or `TooLargeError` once it passes
 * `maxBytes`: refused at once when the server says so in Content-Length,
 * otherwise as soon as the bytes read do, the rest never downloaded.
 */
export async function readCapped(response: Response, maxBytes: number): Promise<string> {
	const declared = Number(response.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > maxBytes) {
		// A cancel that fails mustn't hide why the answer was refused.
		await response.body?.cancel().catch(() => {});
		throw new TooLargeError(maxBytes);
	}
	if (!response.body) return '';
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > maxBytes) {
			await reader.cancel().catch(() => {});
			throw new TooLargeError(maxBytes);
		}
		chunks.push(value);
	}
	// Decoded once, whole: a character split across two chunks stays whole.
	return new TextDecoder().decode(Buffer.concat(chunks));
}

/** An outside source couldn't be read; the message says why, for the source's own error. */
export class FetchFailedError extends Error {}

/**
 * Why an answer that isn't ok is refused. A redirect is never followed
 * (decision 0036): the source could send the bot to any host, the VM's own
 * included, and neither Lodestone source redirects today (checked 2026-12-15).
 */
function refusalOf(response: Response): string {
	if (response.status < 300 || response.status >= 400) return `HTTP ${response.status}`;
	const host = URL.parse(response.headers.get('Location') ?? '', response.url || undefined)?.host;
	return `redirected (HTTP ${response.status})${host ? ` to ${host}` : ''}, which isn't followed`;
}

export interface FetchCappedOptions {
	headers: Record<string, string>;
	/** The caller's own abort (shutdown), which goes back as it came, not as the source failing. */
	signal: AbortSignal;
	timeoutMs: number;
	maxBytes: number;
}

/**
 * A GET of an outside source under decision 0036's rules: no redirect
 * followed, no answer longer than `timeoutMs`, none larger than `maxBytes`.
 * The text, or `FetchFailedError` saying why not.
 */
export async function fetchCapped(url: string, options: FetchCappedOptions): Promise<string> {
	const { signal, timeoutMs } = options;
	// setTimeout rather than AbortSignal.timeout, which fake timers can't advance.
	const timeout = new AbortController();
	const timer = setTimeout(() => timeout.abort(), timeoutMs);
	try {
		const response = await fetch(url, {
			headers: options.headers,
			redirect: 'manual',
			signal: AbortSignal.any([signal, timeout.signal]),
		});
		if (!response.ok) {
			// Unread, it holds the connection until garbage collection.
			await response.body?.cancel();
			throw new FetchFailedError(refusalOf(response));
		}
		return await readCapped(response, options.maxBytes);
	} catch (error) {
		if (signal.aborted) throw signal.reason;
		if (error instanceof FetchFailedError) throw error;
		if (error instanceof TooLargeError) throw new FetchFailedError(error.message);
		const reason = timeout.signal.aborted ? `no answer within ${timeoutMs / 1000} s` : 'the request failed';
		throw new FetchFailedError(reason, { cause: error });
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The failure's cause, for the source's own error, only when it has one:
 * `{ cause: undefined }` would still give that error a `cause` of its own.
 */
export function causeOf(error: FetchFailedError): ErrorOptions | undefined {
	return 'cause' in error ? { cause: error.cause } : undefined;
}
