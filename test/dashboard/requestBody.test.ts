import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { readAutomationInput, readEnabled } from '../../src/dashboard/automationsApi.ts';
import { fieldsOf, idParam, jsonLimit } from '../../src/dashboard/requestBody.ts';
import { readNoticesChannel, readRoleSettings } from '../../src/dashboard/settingsApi.ts';

const notObjects = [null, undefined, 'text', 42, true, []];

describe('fieldsOf', () => {
	it("gives an object's own fields", () => {
		expect(fieldsOf({ name: 'Mounts' })).toEqual({ name: 'Mounts' });
	});

	it.each(notObjects.filter((value) => !Array.isArray(value)))('gives no fields for %s', (value) => {
		expect(fieldsOf(value)).toEqual({});
	});

	it("gives an array, which has none of a reader's fields", () => {
		expect(fieldsOf([])['name']).toBeUndefined();
	});
});

describe("the automations and settings readers, given a body that isn't an object", () => {
	it.each(notObjects)('refuse %s', (body) => {
		expect(readAutomationInput(body)).toBeNull();
		expect(readEnabled(body)).toBeNull();
		expect(readRoleSettings(body)).toBeNull();
		expect(readNoticesChannel(body)).toBeNull();
	});
});

describe('jsonLimit and idParam', () => {
	const app = new Hono();
	app.post('/things/:thingId', jsonLimit(10), (c) => c.json({ id: idParam(c, 'thingId') }));
	const post = (id: string, body = '{}') =>
		app.request(`/things/${id}`, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } });

	it('reads an id of up to 15 digits, and nothing else', async () => {
		expect(await (await post('42')).json()).toEqual({ id: 42 });
		expect(await (await post('9'.repeat(15))).json()).toEqual({ id: 999_999_999_999_999 });
		for (const id of ['9'.repeat(16), '-1', '1.5', 'abc']) {
			expect(await (await post(id)).json()).toEqual({ id: null });
		}
	});

	it('answers a body past the limit 413 too-large, as /app reads it', async () => {
		const answer = await post('1', JSON.stringify({ text: 'too long' }));
		expect(answer.status).toBe(413);
		expect(await answer.json()).toEqual({ error: 'too-large' });
	});
});
