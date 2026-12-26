import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { startSession } from '../../src/dashboard/sessions.ts';

// What every dashboard route test signs in with: one app's Discord login and
// clock, and a session cookie for a user.

export const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
export const NOW = 1_000_000;

/** The cookie of a session started at `NOW`. */
export function signedIn(userId = 'u1'): { Cookie: string } {
	return { Cookie: `__Host-session=${startSession({ id: userId, username: 'Alex' }, NOW).token}` };
}
