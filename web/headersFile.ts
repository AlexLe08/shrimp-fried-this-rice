// Cloudflare's `_headers` (public/_headers), read as its Workers static assets
// read it, so `vite preview` can send the same headers on the development
// hostname and a test can check the policy each page gets (decision 0038,
// item 6). From Cloudflare's docs (2026-12-17): rules apply in the byte order
// of their patterns, not the file's; a rule's `! Name` lines remove what
// earlier rules set, before its own are set; the same header set twice is
// joined with a comma; `:name` matches anything but a slash and `*` anything.
// Production answers to the file itself: this only mirrors it.

export interface HeaderRule {
	pattern: string;
	detach: string[];
	set: [name: string, value: string][];
}

export function parseHeaders(text: string): HeaderRule[] {
	const rules: HeaderRule[] = [];
	for (const raw of text.split('\n')) {
		const line = raw.trimEnd();
		if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
		if (!/^\s/.test(line)) {
			rules.push({ pattern: line, detach: [], set: [] });
			continue;
		}
		const rule = rules.at(-1);
		if (!rule) throw new Error(`_headers: a header before any pattern: ${line}`);
		const entry = line.trim();
		if (entry.startsWith('! ')) {
			rule.detach.push(entry.slice(2).trim().toLowerCase());
			continue;
		}
		const colon = entry.indexOf(':');
		if (colon < 1) throw new Error(`_headers: not a header: ${line}`);
		rule.set.push([entry.slice(0, colon).trim().toLowerCase(), entry.slice(colon + 1).trim()]);
	}
	return rules;
}

function matches(pattern: string, path: string): boolean {
	const source = pattern
		.split(/(:[A-Za-z]\w*|\*)/)
		.map((part) => (part === '*' ? '.*' : part.startsWith(':') ? '[^/]+' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
		.join('');
	return new RegExp(`^${source}$`).test(path);
}

// Paths are ASCII, where comparing UTF-16 code units is comparing bytes.
const byteOrder = (a: HeaderRule, b: HeaderRule) => (a.pattern < b.pattern ? -1 : a.pattern > b.pattern ? 1 : 0);

/** The headers a path gets, names in lower case. */
export function headersFor(rules: HeaderRule[], path: string): Map<string, string> {
	const headers = new Map<string, string>();
	for (const rule of rules.filter((candidate) => matches(candidate.pattern, path)).sort(byteOrder)) {
		for (const name of rule.detach) headers.delete(name);
		for (const [name, value] of rule.set) {
			const earlier = headers.get(name);
			headers.set(name, earlier === undefined ? value : `${earlier}, ${value}`);
		}
	}
	return headers;
}
