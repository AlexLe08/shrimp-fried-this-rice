/** An EventSource the test drives: each one opened is kept, and sends what the test says. */
export class FakeEventSource extends EventTarget {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSED = 2;
	static opened: FakeEventSource[] = [];
	readyState = FakeEventSource.CONNECTING;
	readonly url: string;

	constructor(url: string) {
		super();
		this.url = url;
		FakeEventSource.opened.push(this);
	}

	close() {
		this.readyState = FakeEventSource.CLOSED;
	}

	send(type: string, data: unknown = '') {
		if (this.readyState === FakeEventSource.CLOSED) return;
		this.readyState = FakeEventSource.OPEN;
		this.dispatchEvent(new MessageEvent(type, { data: typeof data === 'string' ? data : JSON.stringify(data) }));
	}

	/** The connection failed: the browser reconnects by itself, or, `closed`, has given up (an HTTP error). */
	fail(closed = false) {
		this.readyState = closed ? FakeEventSource.CLOSED : FakeEventSource.CONNECTING;
		this.dispatchEvent(new Event('error'));
	}
}
