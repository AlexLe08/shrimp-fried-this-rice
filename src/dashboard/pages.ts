import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';

type Page = HtmlEscapedString | Promise<HtmlEscapedString>;

// Every value interpolated below is escaped by `html`; nothing here uses raw().
function layout(title: string, body: Page): Page {
	return html`<!doctype html>
		<html lang="en">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>${title} · Shrimp Fried Rice</title>
			</head>
			<body>
				<main>${body}</main>
			</body>
		</html>`;
}

/** A page for a login that didn't complete, or one that isn't there: what happened, and the way back. */
export function messagePage(title: string, message: string): Page {
	return layout(
		title,
		html`<h1>${title}</h1>
			<p>${message}</p>
			<p><a href="/app/">Back to the dashboard</a></p>`,
	);
}

/** A role offered for a setting: not @everyone, nor one an integration holds. */
export interface RoleChoice {
	id: string;
	name: string;
}

/** Where the generated pictures are served: the dashboard's own copies, as its CSP allows images only from listed places. */
export function generatedPicturePath(index: number): string {
	return `/pictures/generated/${index}.png`;
}
