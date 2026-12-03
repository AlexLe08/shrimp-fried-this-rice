import {
	createBridge,
	type BridgeKeys,
	type BridgeWebhook,
	type MinecraftBridge,
} from '../../src/minecraft/storage.ts';

export const TEST_KEYS: BridgeKeys = { request: Buffer.alloc(32, 1), response: Buffer.alloc(32, 2) };

/** Saves a bridge with fixed webhooks and keys; a test passes only what it checks. */
export function testBridge(
	options: {
		guildId?: string;
		serverName?: string;
		now?: number;
		keys?: BridgeKeys;
		chat?: Partial<BridgeWebhook>;
		alerts?: Partial<BridgeWebhook>;
	} = {},
): MinecraftBridge {
	return createBridge({
		guildId: options.guildId ?? 'g1',
		chat: { channelId: 'chat', webhookId: 'wh-chat', token: 'tok-chat', ...options.chat },
		alerts: { channelId: 'alerts', webhookId: 'wh-alerts', token: 'tok-alerts', ...options.alerts },
		keys: options.keys ?? TEST_KEYS,
		serverName: options.serverName ?? 'Survival',
		now: options.now ?? 1000,
	});
}
