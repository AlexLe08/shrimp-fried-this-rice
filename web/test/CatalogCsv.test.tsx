import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogCsv } from '../src/CatalogCsv.tsx';

const GUILD = '123456789012345678';
const BASE = `/api/servers/${GUILD}/collections/7`;

const csvFile = (text: string, name = 'mounts.csv', type = 'application/vnd.ms-excel') =>
	new File([text], name, { type });

function renderSection(answer: () => Response) {
	const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(answer()));
	const onChange = vi.fn();
	const save = vi.fn();
	render(
		<CatalogCsv
			guildId={GUILD}
			collectionId={7}
			fetchFn={fetchFn as unknown as typeof fetch}
			onChange={onChange}
			save={save}
		/>,
	);
	return { fetchFn, onChange, save };
}

const choose = (file: File) => fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });

describe("a collection's spreadsheet on its catalog (B8g)", () => {
	afterEach(() => {
		cleanup();
	});

	it('imports a file as text/csv whatever its own type, says what it did, and reads the catalog again', async () => {
		const { fetchFn, onChange } = renderSection(
			() =>
				new Response(JSON.stringify({ added: 2, duplicates: 1, overLimit: 0, invalid: 1, invalidLines: [4] }), {
					status: 200,
				}),
		);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Import' }).disabled).toBe(true);

		const file = csvFile('Kirin,Trials\n');
		choose(file);
		fireEvent.click(screen.getByRole('button', { name: 'Import' }));

		expect(await screen.findByText('Added 2 items.')).toBeTruthy();
		expect(screen.getByText('1 item already there, or repeated in the file, left as they were.')).toBeTruthy();
		expect(screen.getByText(/1 row left out .*: line 4\./)).toBeTruthy();
		expect(fetchFn).toHaveBeenCalledWith(`${BASE}/import`, {
			method: 'POST',
			headers: { 'Content-Type': 'text/csv' },
			body: file,
		});
		expect(onChange).toHaveBeenCalledWith('changed');
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Import' }).disabled).toBe(true);
	});

	it('refuses a file too large or not a CSV before sending it', async () => {
		const { fetchFn } = renderSection(() => new Response('{}'));

		choose(csvFile('x'.repeat(256 * 1024 + 1)));
		fireEvent.click(screen.getByRole('button', { name: 'Import' }));
		expect(await screen.findByText(/over 256 KiB/)).toBeTruthy();

		choose(csvFile('Kirin', 'mounts.xlsx'));
		fireEvent.click(screen.getByRole('button', { name: 'Import' }));
		expect(await screen.findByText(/Choose a \.csv file/)).toBeTruthy();
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it("says how to save a file that isn't UTF-8", async () => {
		const { onChange } = renderSection(() => new Response(JSON.stringify({ error: 'not-utf8' }), { status: 400 }));

		choose(csvFile('Été,\n'));
		fireEvent.click(screen.getByRole('button', { name: 'Import' }));

		expect(await screen.findByText(/save it as CSV UTF-8/)).toBeTruthy();
		expect(onChange).not.toHaveBeenCalled();
	});

	it('saves the export under its own name, and says when Discord had not named everyone yet', async () => {
		let unnamed = '0';
		const { save } = renderSection(
			() =>
				new Response('﻿Member,Obtained\r\n', {
					headers: {
						'Content-Type': 'text/csv; charset=utf-8',
						'Content-Disposition': 'attachment; filename="ff14-mounts.csv"',
						'Unnamed-Members': unnamed,
					},
				}),
		);

		fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
		expect(await screen.findByText('Downloaded ff14-mounts.csv.')).toBeTruthy();
		expect(save).toHaveBeenCalledWith(expect.any(Blob), 'ff14-mounts.csv');

		unnamed = '12';
		fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
		expect(await screen.findByText(/12 members weren't named yet, .* download again in a minute/)).toBeTruthy();
	});

	it("saves nothing when the bot isn't the one answering", async () => {
		const { save } = renderSection(
			() => new Response('<html>Cloudflare</html>', { headers: { 'Content-Type': 'text/html' } }),
		);

		fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

		expect(await screen.findByText(/The bot didn't answer/)).toBeTruthy();
		expect(save).not.toHaveBeenCalled();
	});

	it('ends the page when the session is over', async () => {
		const { onChange } = renderSection(() => new Response('{}', { status: 401 }));

		fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

		await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith('signed-out'));
	});

	it("reads Cloudflare's 502 page while the bot restarts as the bot not answering", async () => {
		const { save } = renderSection(
			() => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
		);

		fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

		expect(await screen.findByText(/It may be restarting/)).toBeTruthy();
		expect(save).not.toHaveBeenCalled();
	});

	it('has the page read again when the collection was deleted meanwhile', async () => {
		const { onChange } = renderSection(() => new Response(JSON.stringify({ error: 'not-found' }), { status: 404 }));

		choose(csvFile('Kirin,Trials\n'));
		fireEvent.click(screen.getByRole('button', { name: 'Import' }));

		await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith('changed'));
	});

	it('offers neither action while one is under way', async () => {
		let answer: (response: Response) => void = () => {};
		const fetchFn = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
		render(
			<CatalogCsv
				guildId={GUILD}
				collectionId={7}
				fetchFn={fetchFn as unknown as typeof fetch}
				onChange={vi.fn()}
				save={vi.fn()}
			/>,
		);

		choose(csvFile('Kirin,Trials\n'));
		fireEvent.click(screen.getByRole('button', { name: 'Import' }));

		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Import' }).disabled).toBe(true);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download CSV' }).disabled).toBe(true);
		answer(new Response(JSON.stringify({ added: 1, duplicates: 0, overLimit: 0, invalid: 0, invalidLines: [] })));
		expect(await screen.findByText('Added 1 item.')).toBeTruthy();
		expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download CSV' }).disabled).toBe(false);
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});
});
