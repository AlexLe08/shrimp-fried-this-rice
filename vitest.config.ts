import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		// web/ has its own tests, in a browser environment (web/vite.config.ts).
		include: ['test/**/*.test.ts'],
		setupFiles: ['./test/setup.ts'],
		coverage: {
			provider: 'v8',
			reporter: ['text', 'html'],
			include: ['src/**/*.ts'],
			exclude: ['src/index.ts', 'src/deploy-commands.ts', 'src/minecraft/bridge/main.ts', 'src/core/types/**'],
		},
	},
});
