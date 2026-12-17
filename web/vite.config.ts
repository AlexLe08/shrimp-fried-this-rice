import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { BOT_PATHS } from './botPaths.ts';
import { headersFor, parseHeaders } from './headersFile.ts';

// The bot's dashboard when it runs locally (README: DASHBOARD_PORT in .env).
const botPort = process.env['DASHBOARD_PORT'] ?? '8787';
const bot = `http://127.0.0.1:${botPort}`;

// The development hostname's tunnel ends at `vite preview` on this port
// (ORACLE_CLOUD_DEPLOYMENT.md, section 15; decision 0038).
const DEV_HOSTNAME = 'shrimp-dev.alexle.dev';
const PREVIEW_PORT = 4173;

// `vite preview` sends public/_headers' headers, as Cloudflare does in
// production, so a page's policy (the accounts page's images) is tried on the
// development hostname before it merges. Read once when the preview starts;
// the bot's paths, proxied, keep the bot's own.
function cloudflareHeaders(): Plugin {
	return {
		name: 'cloudflare-headers',
		configurePreviewServer(server) {
			const rules = parseHeaders(readFileSync(new URL('./public/_headers', import.meta.url), 'utf8'));
			server.middlewares.use((request, response, next) => {
				const path = (request.url ?? '/').split('?')[0] ?? '/';
				if (path === '/app' || path.startsWith('/app/')) {
					for (const [name, value] of headersFor(rules, path)) response.setHeader(name, value);
				}
				next();
			});
		},
	};
}

export default defineConfig({
	// Cloudflare serves the files under /app (wrangler.jsonc's base_path), so
	// every URL Vite writes into index.html starts with it.
	base: '/app/',
	plugins: [react(), cloudflareHeaders()],
	server: {
		// In production the app and the bot share one origin; locally Vite
		// passes the bot's paths on, so the app's requests are the same.
		// `vite preview` takes this list too (its proxy defaults to this one).
		proxy: Object.fromEntries(BOT_PATHS.map((path) => [path, bot])),
	},
	preview: {
		// Only the preview server, which serves the built files, answers for
		// the development hostname: the dev server's advisories (file reads,
		// one remote code execution) are for one exposed like a tunnel exposes
		// it (decision 0038). Without the name here Vite refuses its requests.
		allowedHosts: [DEV_HOSTNAME],
		// IPv4 and a fixed port, where the tunnel's ingress points: `localhost`
		// can be ::1, and another free port would leave the tunnel answering 502.
		host: '127.0.0.1',
		port: PREVIEW_PORT,
		strictPort: true,
	},
	test: {
		environment: 'jsdom',
		include: ['test/**/*.test.{ts,tsx}'],
	},
});
