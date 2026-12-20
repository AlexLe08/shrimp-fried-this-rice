import { channelName, type UndeletedWebhook } from './bridgeConfig.ts';
import { Notice } from './ui.tsx';

/**
 * Old webhooks Discord wouldn't delete after regenerating or removing: they
 * still post for anyone with the old config, so they're named for the admin
 * to delete by hand. Nothing when there are none.
 */
export function UndeletedWebhooks({ webhooks }: { webhooks: UndeletedWebhook[] }) {
	if (webhooks.length === 0) return null;
	const one = webhooks.length === 1;
	return (
		<Notice as="section" kind="problem">
			<p>
				Discord wouldn't delete {one ? 'an old webhook' : 'these old webhooks'}, so anyone with the old config can still
				post through {one ? 'it' : 'them'}. Delete {one ? 'it' : 'them'} in the channel's settings, under Integrations,
				then Webhooks:
			</p>
			<ul>
				{webhooks.map((webhook) => (
					<li key={webhook.webhookId}>
						ID {webhook.webhookId} in {channelName(webhook.channel)}
					</li>
				))}
			</ul>
		</Notice>
	);
}
