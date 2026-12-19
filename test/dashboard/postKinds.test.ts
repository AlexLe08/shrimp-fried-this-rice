import { describe, expect, it } from 'vitest';
import { POST_KINDS as PAGE_POST_KINDS } from '../../web/src/bridgeSettings.ts';
import { POST_KINDS } from '../../src/minecraft/bridge/settings.ts';

// The site can't import the bot's code (decision 0019), so a bridge's settings
// page keeps its own copy of the kinds of post: one missing there couldn't be
// switched off, and the page would send it switched back on.
describe("a bridge's settings page's kinds of post (web/src/bridgeSettings.ts)", () => {
	it("are the helper's, in its order", () => {
		expect(PAGE_POST_KINDS).toEqual(POST_KINDS);
	});
});
