import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelSelect, RoleSelect, cantPostNote } from '../src/ChoiceSelects.tsx';

afterEach(cleanup);

const optionTexts = () => screen.getAllByRole('option').map((option) => option.textContent);

describe('ChannelSelect', () => {
	it('lists the leading options, then each channel with its note, and says which was chosen', () => {
		const onChange = vi.fn();
		render(
			<ChannelSelect
				channels={[
					{ id: '1', name: 'general', botCanPost: true },
					{ id: '2', name: 'news', botCanPost: false },
				]}
				note={cantPostNote}
				value=""
				onChange={onChange}
			>
				<option value="">None</option>
			</ChannelSelect>,
		);
		expect(optionTexts()).toEqual(['None', '#general', "#news (the bot can't post here)"]);
		fireEvent.change(screen.getByRole('combobox'), { target: { value: '2' } });
		expect(onChange).toHaveBeenCalledWith('2');
	});
});

describe('RoleSelect', () => {
	it('lists roles by name', () => {
		render(<RoleSelect roles={[{ id: '1', name: 'Members' }]} value="1" onChange={vi.fn()} />);
		expect(optionTexts()).toEqual(['Members']);
	});

	it('lists roles to ping as mentions, marking one only Mention Everyone reaches', () => {
		render(
			<RoleSelect
				ping
				roles={[
					{ id: '1', name: 'Raid', mentionable: true },
					{ id: '2', name: 'Staff', mentionable: false },
				]}
				value=""
				disabled
				onChange={vi.fn()}
			>
				<option value="">No one</option>
			</RoleSelect>,
		);
		expect(optionTexts()).toEqual(['No one', '@Raid', '@Staff (takes Mention Everyone)']);
		expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(true);
	});
});
