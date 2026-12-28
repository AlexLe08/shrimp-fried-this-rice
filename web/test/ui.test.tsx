import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOME_PATH } from '../src/routes.ts';
import { createRef } from 'react';
import {
	Button,
	ButtonRow,
	ChoiceList,
	ConnectionStatus,
	CopyText,
	Field,
	FormOutcome,
	Hint,
	LoadFailure,
	LoadProblem,
	Notice,
	PageHeader,
	PageErrorBoundary,
	PageSection,
	StatusLines,
	TableScroll,
	VisuallyHidden,
} from '../src/ui.tsx';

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

	describe('collapsible', () => {
		const renderCollapsible = () =>
			render(
				<PageSection collapsible headingId="trial-members-heading" title="Trial members">
					<label>
						Name <input />
					</label>
				</PageSection>,
			);

		it('starts open, its heading a button saying so and naming what it shows and hides', () => {
			renderCollapsible();
			const toggle = screen.getByRole('button', { name: 'Trial members' });

			expect(screen.getByRole('heading', { level: 2, name: 'Trial members' }).contains(toggle)).toBe(true);
			expect(screen.getByRole('region', { name: 'Trial members' })).toBeTruthy();
			expect(toggle.getAttribute('aria-expanded')).toBe('true');
			expect(document.getElementById(toggle.getAttribute('aria-controls')!)?.hidden).toBe(false);
		});

		it('hides the rest when its heading is clicked, keeping what was typed, and shows it again', () => {
			renderCollapsible();
			const toggle = screen.getByRole('button', { name: 'Trial members' });
			fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Alex' } });

			fireEvent.click(toggle);
			expect(toggle.getAttribute('aria-expanded')).toBe('false');
			expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();

			fireEvent.click(toggle);
			expect(toggle.getAttribute('aria-expanded')).toBe('true');
			expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Alex');
		});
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

describe('CopyText', () => {
	it('is a read-only box named by its label, holding the text as it is', () => {
		render(<CopyText label="mcbridge.json" rows={4} text={'{\n  "a": 1\n}'} />);
		const box = screen.getByLabelText('mcbridge.json') as HTMLTextAreaElement;
		expect(box.readOnly).toBe(true);
		expect(box.value).toBe('{\n  "a": 1\n}');
		expect(box.className).toBe('copy-text');
		expect(box.closest('.field')).not.toBeNull();
	});
});

describe('refs', () => {
	it("reach a Button's and a Notice's element, for the focus moves the pages make", () => {
		const button = createRef<HTMLButtonElement>();
		const notice = createRef<HTMLElement>();
		render(
			<>
				<Button type="button" ref={button}>
					Delete
				</Button>
				<Notice as="section" ref={notice} tabIndex={-1}>
					<p>Deleted.</p>
				</Notice>
			</>,
		);
		expect(button.current?.textContent).toBe('Delete');
		expect(notice.current?.tagName).toBe('SECTION');
	});
});

describe('ButtonRow', () => {
	it('holds its buttons side by side, with no text between them', () => {
		const { container } = render(
			<ButtonRow>
				<Button type="button">Save</Button>
				<Button type="button">Cancel</Button>
			</ButtonRow>,
		);
		const row = container.firstElementChild!;
		expect(row.className).toBe('button-row');
		expect(row.textContent).toBe('SaveCancel');
	});
});

describe('FormOutcome', () => {
	it('keeps its live region mounted, so an outcome after none is read out', () => {
		const { container, rerender } = render(<FormOutcome outcome={null} />);
		const region = container.firstElementChild!;
		expect(region.getAttribute('aria-live')).toBe('polite');
		expect(region.childElementCount).toBe(0);
		rerender(<FormOutcome outcome={{ kind: 'saved', text: 'Saved.' }} />);
		expect(container.firstElementChild).toBe(region);
		expect(screen.getByText('Saved.').className).toBe('notice notice-saved');
		rerender(<FormOutcome outcome={{ kind: 'problem', text: 'Too many requests.' }} />);
		expect(screen.getByText('Too many requests.').className).toBe('notice notice-problem');
	});
});

describe('LoadProblem', () => {
	it('offers Try again when trying again can help', () => {
		const retry = vi.fn();
		render(<LoadProblem text="The bot didn't answer." way={{ retry }} />);
		const notice = screen.getByText("The bot didn't answer.").parentElement!;
		expect(notice.className).toBe('notice notice-problem');
		expect(notice.getAttribute('aria-live')).toBe('polite');
		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(retry).toHaveBeenCalledTimes(1);
	});

	it('gives the way out instead when it can’t', () => {
		render(<LoadProblem text="You're signed out." way={{ href: '/', label: 'Go to the dashboard' }} />);
		expect(screen.queryByRole('button')).toBeNull();
		expect(screen.getByRole('link', { name: 'Go to the dashboard' }).getAttribute('href')).toBe('/');
	});

	it('has no heading unless asked, and the level asked for when it is', () => {
		const { rerender } = render(<LoadProblem text="The bot didn't answer." way={{ retry: vi.fn() }} />);
		expect(screen.queryByRole('heading')).toBeNull();

		rerender(
			<LoadProblem text="The bot didn't answer." way={{ retry: vi.fn() }} heading={{ text: 'No data', level: 1 }} />,
		);
		expect(screen.getByRole('heading', { level: 1, name: 'No data' })).toBeTruthy();

		rerender(
			<LoadProblem text="The bot didn't answer." way={{ retry: vi.fn() }} heading={{ text: 'No data', level: 3 }} />,
		);
		expect(screen.getByRole('heading', { level: 3, name: 'No data' })).toBeTruthy();
		// Inside the notice, so the heading names the problem it's for.
		expect(screen.getByRole('heading').closest('.notice-problem')).toBeTruthy();
	});
});

describe('LoadFailure', () => {
	const home = () => screen.getByRole('link', { name: 'Go to the dashboard' }).getAttribute('href');

	it('offers Try again for a problem trying again can help with', () => {
		for (const problem of ['too-many-requests', 'unreachable', 'failed']) {
			const retry = vi.fn();
			render(<LoadFailure problem={problem} text="It failed." retry={retry} />);
			fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
			expect(retry).toHaveBeenCalledTimes(1);
			cleanup();
		}
	});

	it('sends the signed out to the dashboard, to sign in', () => {
		render(
			<LoadFailure
				problem="signed-out"
				text="You're signed out."
				retry={vi.fn()}
				notFound={{ href: '/app/servers/1/minecraft', label: 'Go to its Minecraft servers' }}
			/>,
		);
		expect(screen.queryByRole('button')).toBeNull();
		expect(home()).toBe(HOME_PATH);
	});

	it('sends a page not found to the dashboard, or where the page says', () => {
		const { rerender } = render(<LoadFailure problem="not-found" text="Not found." retry={vi.fn()} />);
		expect(screen.queryByRole('button')).toBeNull();
		expect(home()).toBe(HOME_PATH);

		rerender(
			<LoadFailure
				problem="not-found"
				text="Not found."
				retry={vi.fn()}
				notFound={{ href: '/app/servers/1/minecraft', label: 'Go to its Minecraft servers' }}
			/>,
		);
		expect(screen.getByRole('link', { name: 'Go to its Minecraft servers' }).getAttribute('href')).toBe(
			'/app/servers/1/minecraft',
		);
	});

	it("offers Try again for a section's not found, still sending the signed out to the dashboard", () => {
		const retry = vi.fn();
		const { rerender } = render(<LoadFailure problem="not-found" text="Not found." retry={retry} notFound="retry" />);
		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(retry).toHaveBeenCalledTimes(1);

		rerender(<LoadFailure problem="signed-out" text="You're signed out." retry={retry} notFound="retry" />);
		expect(screen.queryByRole('button')).toBeNull();
		expect(home()).toBe(HOME_PATH);
	});
});

describe('PageErrorBoundary', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	function Shown({ broken }: { broken: boolean }) {
		if (broken) throw new TypeError('bad data');
		return (
			<Button type="button" onClick={() => {}}>
				Save
			</Button>
		);
	}

	it("moves focus to the problem's h1 when a page fails once shown, as the focused control went with it", () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { rerender } = render(
			<PageErrorBoundary>
				<Shown broken={false} />
			</PageErrorBoundary>,
		);
		const save = screen.getByRole('button', { name: 'Save' });
		save.focus();

		rerender(
			<PageErrorBoundary>
				<Shown broken />
			</PageErrorBoundary>,
		);

		const heading = screen.getByRole('heading', { level: 1, name: "This page couldn't be shown" });
		expect(document.activeElement).toBe(heading);
	});

	it('leaves focus where it is when it is still on something on the page', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		render(<input aria-label="Search" />);
		const search = screen.getByRole('textbox', { name: 'Search' });
		search.focus();
		const { rerender } = render(
			<PageErrorBoundary>
				<Shown broken={false} />
			</PageErrorBoundary>,
		);

		rerender(
			<PageErrorBoundary>
				<Shown broken />
			</PageErrorBoundary>,
		);

		expect(document.activeElement).toBe(search);
	});
});

describe('StatusLines', () => {
	it('makes the lines needing the reader problem notices, and the rest plain', () => {
		render(
			<StatusLines
				lines={[
					{ text: 'Posts go to #news.', problem: false },
					{ text: 'The bot lacks Create Events.', problem: true },
				]}
			/>,
		);
		expect(screen.getByText('Posts go to #news.').className).toBe('');
		expect(screen.getByText('The bot lacks Create Events.').className).toBe('notice notice-problem');
	});
});

describe('PageHeader', () => {
	it('is the page’s one h1, with what follows it', () => {
		render(
			<PageHeader title="FFXIV">
				<p>The server's Final Fantasy XIV features.</p>
			</PageHeader>,
		);
		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('FFXIV');
		expect(screen.getByText("The server's Final Fantasy XIV features.").parentElement?.tagName).toBe('HEADER');
	});
});

describe('the smaller pieces', () => {
	it('render the element they stand for, with what they are given', () => {
		const { container } = render(
			<>
				<Hint id="roles-hint">Anyone who can give these roles…</Hint>
				<Hint as="span"> (editing)</Hint>
				<ChoiceList>
					<li>Admins</li>
				</ChoiceList>
				<VisuallyHidden>What happens</VisuallyHidden>
				<VisuallyHidden as="p" aria-live="polite">
					Deleted.
				</VisuallyHidden>
				<TableScroll>
					<table />
				</TableScroll>
			</>,
		);
		const hint = screen.getByText('Anyone who can give these roles…');
		expect([hint.tagName, hint.id, hint.className]).toEqual(['P', 'roles-hint', 'hint']);
		expect(screen.getByText('(editing)').tagName).toBe('SPAN');
		expect(container.querySelector('ul')?.className).toBe('choices');
		expect(screen.getByText('What happens').className).toBe('visually-hidden');
		expect(screen.getByText('Deleted.').getAttribute('aria-live')).toBe('polite');
		expect(container.querySelector('table')?.parentElement?.className).toBe('table-scroll');
	});

	it('mark the connection’s state', () => {
		render(
			<>
				<ConnectionStatus state="up">Live.</ConnectionStatus>
				<ConnectionStatus as="section" state="updated">
					<p>The dashboard was updated.</p>
				</ConnectionStatus>
			</>,
		);
		expect(screen.getByText('Live.').className).toBe('status status-up');
		expect(screen.getByText('The dashboard was updated.').parentElement?.className).toBe('status status-updated');
	});
});
