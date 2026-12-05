import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The bot's dashboard when it runs locally (README: DASHBOARD_PORT in .env).
const botPort = process.env['DASHBOARD_PORT'] ?? '8787';
const bot = `http://127.0.0.1:${botPort}`;

export default defineConfig({
	// Cloudflare serves the files under /app (wrangler.jsonc's base_path), so
	// every URL Vite writes into index.html starts with it.
	base: '/app/',
	plugins: [react()],
	server: {
		// In production the app and the bot share one origin; locally the
		// dev server passes the bot's paths on, so the app's requests are the same.
		proxy: { '/health': bot, '/api': bot },
	},
	test: {
		environment: 'jsdom',
		include: ['test/**/*.test.{ts,tsx}'],
	},
});
