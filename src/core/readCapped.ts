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
