import { vi } from 'vitest';

/** The bot's answer: a JSON body with its status. */
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** A fetch giving each answer in turn, the last one from then on. */
export function answering(...answers: (Response | Error)[]) {
	let call = 0;
	return vi.fn(() => {
		const answer = answers[Math.min(call++, answers.length - 1)]!;
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
	}) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}
