import { useBotStatus, type BotStatus } from './useBotStatus.ts';

const STATUS_TEXT: Record<Exclude<BotStatus, 'updated'>, string> = {
	checking: 'Checking whether the bot is reachable…',
	up: 'The bot is reachable.',
	down: "The bot isn't reachable right now. It may be restarting; this page checks again every 30 seconds.",
};

export function App({ fetchFn }: { fetchFn?: typeof fetch }) {
	const status = useBotStatus(fetchFn);

	return (
		<main>
			<h1>Shrimp Fried Rice dashboard</h1>
			<p>The dashboard's new pages will be here. Until then, its pages are at the main address.</p>
			<p>
				<a href="/">Go to the dashboard</a>
			</p>
			<section aria-live="polite" className={`status status-${status}`}>
				{status === 'updated' ? (
					<p>
						The dashboard was updated.{' '}
						<button type="button" onClick={() => window.location.reload()}>
							Reload
						</button>
					</p>
				) : (
					<p>{STATUS_TEXT[status]}</p>
				)}
			</section>
		</main>
	);
}
