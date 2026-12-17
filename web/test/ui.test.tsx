import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, Field, Notice, PageSection } from '../src/ui.tsx';

afterEach(cleanup);

describe('Button', () => {
	it('keeps the type it is given, so one in a form submits only when it says so', () => {
		const onSubmit = vi.fn((event: Event) => event.preventDefault());
		const { container } = render(
			<form onSubmit={(event) => onSubmit(event.nativeEvent)}>
				<Button type="button">Check again</Button>
				<Button type="submit">Save</Button>
			</form>,
		);
		fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
		expect(onSubmit).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(container.querySelector('.button-danger')).toBeNull();
	});

	it('marks the danger form, and passes on what the button does', () => {
		const onClick = vi.fn();
		render(
			<Button type="button" kind="danger" disabled={false} onClick={onClick}>
				Delete
			</Button>,
		);
		const button = screen.getByRole('button', { name: 'Delete' });
		expect(button.className).toBe('button-danger');
		fireEvent.click(button);
		expect(onClick).toHaveBeenCalledTimes(1);
	});
});

describe('Notice', () => {
	it('is a paragraph by default, marked by its kind', () => {
		render(
			<>
				<Notice>Information.</Notice>
				<Notice kind="saved">Saved.</Notice>
				<Notice kind="problem">Something went wrong.</Notice>
			</>,
		);
		expect(screen.getByText('Information.').tagName).toBe('P');
		expect(screen.getByText('Information.').className).toBe('notice');
		expect(screen.getByText('Saved.').className).toBe('notice notice-saved');
		expect(screen.getByText('Something went wrong.').className).toBe('notice notice-problem');
	});

	it('is a section when it holds more than a sentence, keeping its live region', () => {
		render(
			<Notice as="section" kind="problem" aria-live="polite">
				<p>The bot didn't answer.</p>
			</Notice>,
		);
		const notice = screen.getByText("The bot didn't answer.").parentElement!;
		expect(notice.tagName).toBe('SECTION');
		expect(notice.getAttribute('aria-live')).toBe('polite');
		expect(notice.className).toBe('notice notice-problem');
	});
});

describe('PageSection', () => {
	it('is a region named by its heading', () => {
		render(
			<PageSection headingId="notices-channel-heading" title="Notices channel">
				<p>Where the bot tells members.</p>
			</PageSection>,
		);
		const region = screen.getByRole('region', { name: 'Notices channel' });
		expect(region.querySelector('h2')?.id).toBe('notices-channel-heading');
		expect(region.textContent).toContain('Where the bot tells members.');
	});
});

describe('Field', () => {
	it('keeps the label naming its control, with the hint under it', () => {
		render(
			<Field hint="Only text channels are listed.">
				<label>
					Channel <select />
				</label>
			</Field>,
		);
		const select = screen.getByLabelText('Channel');
		const field = select.closest('.field')!;
		expect(field.lastElementChild?.textContent).toBe('Only text channels are listed.');
		expect(field.lastElementChild?.className).toBe('hint');
	});

	it('has no hint unless given one', () => {
		const { container } = render(
			<Field>
				<label>
					Ping <select />
				</label>
			</Field>,
		);
		expect(container.querySelector('.hint')).toBeNull();
	});
});
