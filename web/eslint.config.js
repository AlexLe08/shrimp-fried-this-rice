import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// The bot's rules (../eslint.config.js), and React's rules of hooks, which
// catch effects that read stale values or run on every render.
export default defineConfig([
	globalIgnores(['dist/', '.wrangler/']),
	tseslint.configs.recommended,
	reactHooks.configs.flat.recommended,
	{
		// A promise nobody awaits or catches fails silently in the browser: a
		// save that never says it failed.
		files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}', 'scripts/**/*.ts'],
		languageOptions: { parserOptions: { projectService: true } },
		rules: {
			'@typescript-eslint/no-floating-promises': 'error',
			'@typescript-eslint/no-misused-promises': 'error',
			// useBotLoad's deps are an effect's: checked against its load as useEffect's are.
			'react-hooks/exhaustive-deps': ['warn', { additionalHooks: '^useBotLoad$' }],
		},
	},
]);
