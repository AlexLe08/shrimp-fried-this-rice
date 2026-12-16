import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { BOT_PATHS } from './botPaths.ts';

// The bot's dashboard when it runs locally (README: DASHBOARD_PORT in .env).
const botPort = process.env['DASHBOARD_PORT'] ?? '8787';
const bot = `http://127.0.0.1:${botPort}`;

// The development hostname's tunnel ends at `vite preview` on this port
// (ORACLE_CLOUD_DEPLOYMENT.md, section 15; decision 0038).
const DEV_HOSTNAME = 'shrimp-dev.alexle.dev';
const PREVIEW_PORT = 4173;

export default defineConfig({
	// Cloudflare serves the files under /app (wrangler.jsonc's base_path), so
	// every URL Vite writes into index.html starts with it.
	base: '/app/',
	plugins: [react()],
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
