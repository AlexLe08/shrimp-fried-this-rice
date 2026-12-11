import { describe, expect, it } from 'vitest';
import { readAutomationInput } from '../../src/dashboard/automationsApi.ts';
import { fieldsOf, readEnabled } from '../../src/dashboard/requestBody.ts';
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
