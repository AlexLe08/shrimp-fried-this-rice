import {
	Component,
	createRef,
	useState,
	type ComponentPropsWithRef,
	type HTMLAttributes,
	type ReactNode,
	type Ref,
} from 'react';
import { HOME_PATH } from './routes.ts';

/**
 * The shared pieces every `/app` page is built from (the plan's P1), styled
 * by the style system's custom properties (`styles/tokens.css`). Each renders the element a page wrote by
 * hand before, so headings, labels and live regions read as they did. Only
 * this file writes layout class names: a later redesign restyles these, not
 * every page.
 */

type ButtonProps = Omit<ComponentPropsWithRef<'button'>, 'type' | 'className'> & {
	// Required: a button inside a form submits it unless it says otherwise.
	type: 'button' | 'submit';
	/** For an action that deletes or takes something away, on the button that confirms it. */
	kind?: 'danger';
};

export function Button({ kind, ...props }: ButtonProps) {
	return <button {...props} className={kind === 'danger' ? 'button-danger' : undefined} />;
}

/** Buttons side by side, spaced by the properties rather than by a space between them. */
export function ButtonRow({ children }: { children: ReactNode }) {
	return <div className="button-row">{children}</div>;
}

type NoticeProps = Omit<HTMLAttributes<HTMLElement>, 'className'> & {
	/** Unmarked for information; `saved` once a change is saved; `problem` for anything that needs the reader. */
	kind?: 'saved' | 'problem' | undefined;
	/** A section for a notice holding more than a sentence (paragraphs, a button). */
	as?: 'p' | 'section';
	/** For a notice that takes focus once it says what happened. */
	ref?: Ref<HTMLElement>;
};

export function Notice({ kind, as = 'p', ref, ...props }: NoticeProps) {
	const className = kind ? `notice notice-${kind}` : 'notice';
	return as === 'section' ? (
		<section {...props} ref={ref} className={className} />
	) : (
		<p {...props} ref={ref as Ref<HTMLParagraphElement>} className={className} />
	);
}

/** A form's outcome, in a live region that stays mounted, so each new outcome is read out. */
export function FormOutcome({ outcome }: { outcome: { kind: 'saved' | 'problem'; text: ReactNode } | null }) {
	return <div aria-live="polite">{outcome && <Notice kind={outcome.kind}>{outcome.text}</Notice>}</div>;
}

/**
 * What a page or section shows when its data couldn't be had: the problem,
 * then Try again, or a way out when trying again can't help (signed out, or
 * not theirs to see). `heading` gives it one, for where it stands in for
 * what would have had its own: level 1 in place of a whole page, whose `h1`
 * the keyboard's focus and a screen reader's heading list go to.
 */
export function LoadProblem({
	text,
	way,
	heading,
}: {
	text: ReactNode;
	way: { retry: () => void } | { href: string; label: string };
	heading?: { text: string; level: 1 | 2 | 3 };
}) {
	const Heading = heading ? (`h${heading.level}` as const) : null;
	return (
		<Notice as="section" kind="problem" aria-live="polite">
			{heading && Heading && <Heading>{heading.text}</Heading>}
			<p>{text}</p>
			{'retry' in way ? (
				<Button type="button" onClick={way.retry}>
					Try again
				</Button>
			) : (
				<p>
					<a href={way.href}>{way.label}</a>
				</p>
			)}
		</Notice>
	);
}

/**
 * A page's own data that couldn't be had: Try again, unless trying again
 * can't help. Signed out goes to the dashboard to sign in; not found (not
 * theirs to see, or gone) to `notFound`, or the dashboard too. A section
 * passes `notFound="retry"`: its page loaded with the same rights a moment
 * before, so its not found is likelier Discord not answering.
 */
export function LoadFailure({
	problem,
	text,
	retry,
	notFound,
}: {
	problem: string;
	text: ReactNode;
	retry: () => void;
	notFound?: { href: string; label: string } | 'retry';
}) {
	const dashboard = { href: HOME_PATH, label: 'Go to the dashboard' };
	return (
		<LoadProblem
			text={text}
			way={
				problem === 'signed-out'
					? dashboard
					: problem !== 'not-found' || notFound === 'retry'
						? { retry }
						: (notFound ?? dashboard)
			}
		/>
	);
}

/**
 * A page that throws while it renders shows a problem in its place, rather
 * than React taking down the whole site with it: the server's navigation and
 * the bot's status stay. The likeliest cause is data from a bot deployed
 * since the page loaded, which a reload fetches the site for.
 */
export class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
	override state = { failed: false };
	private readonly problemRef = createRef<HTMLDivElement>();

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override componentDidCatch(error: unknown) {
		console.error('A page failed to render:', error);
	}

	// A page that fails once shown (on data that arrived) takes the focused
	// control with it, leaving focus on the body: it goes to the problem's
	// heading, which a screen reader then reads, as it may not read a live
	// region that appears with its text in it. A page failing as it opens is
	// left to App, which focuses the new page's h1 itself.
	override componentDidUpdate(_: unknown, before: { failed: boolean }) {
		if (before.failed || !this.state.failed) return;
		if (document.activeElement && document.activeElement !== document.body) return;
		const heading = this.problemRef.current?.querySelector('h1');
		if (!heading) return;
		heading.setAttribute('tabindex', '-1');
		heading.focus();
	}

	override render() {
		if (!this.state.failed) return this.props.children;
		return (
			<div ref={this.problemRef}>
				<LoadProblem
					heading={{ text: "This page couldn't be shown", level: 1 }}
					text="This page ran into a problem showing what the bot sent. The dashboard may have been updated: reloading gets the latest."
					way={{ retry: () => window.location.reload() }}
				/>
			</div>
		);
	}
}

/** Lines saying how something stands, those needing the reader as problem notices. */
export function StatusLines({ lines }: { lines: { text: string; problem: boolean }[] }) {
	return (
		<>
			{lines.map(({ text, problem }) =>
				problem ? (
					<Notice key={text} kind="problem">
						{text}
					</Notice>
				) : (
					<p key={text}>{text}</p>
				),
			)}
		</>
	);
}

/** The top of a page: its `h1`, then what's given (an intro, links to its other pages). */
export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
	return (
		<header className="page-header">
			<h1>{title}</h1>
			{children}
		</header>
	);
}

/**
 * A part of a page under its own heading, which names it for screen readers.
 * `collapsible` makes the heading a button that hides and shows the rest,
 * open at first. A button inside the heading, not `<details>`: a heading in
 * a `<summary>` stops being one for some screen readers, and this keeps the
 * page's headings to move between. What it hides stays mounted, so a live
 * section keeps its stream and a form keeps what was typed.
 */
export function PageSection({
	headingId,
	title,
	collapsible = false,
	children,
}: {
	headingId: string;
	title: ReactNode;
	collapsible?: boolean;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(true);
	if (!collapsible) {
		return (
			<section aria-labelledby={headingId} className="section">
				<h2 id={headingId}>{title}</h2>
				{children}
			</section>
		);
	}
	const bodyId = `${headingId}-body`;
	return (
		<section aria-labelledby={headingId} className="section">
			<h2 id={headingId}>
				<button
					type="button"
					className="section-toggle"
					aria-expanded={open}
					aria-controls={bodyId}
					onClick={() => setOpen(!open)}
				>
					{/* An element, not CSS content, so screen readers don't read the arrow into the heading's name. */}
					<span aria-hidden="true" className="section-toggle-icon">
						▸
					</span>
					{title}
				</button>
			</h2>
			<div id={bodyId} hidden={!open}>
				{children}
			</div>
		</section>
	);
}

type HintProps = Omit<HTMLAttributes<HTMLElement>, 'className'> & {
	/** A span for a hint inside a line, such as a table's heading. */
	as?: 'p' | 'span';
};

/** Smaller, quieter text saying what a control or a list is for. */
export function Hint({ as = 'p', ...props }: HintProps) {
	return as === 'span' ? <span {...props} className="hint" /> : <p {...props} className="hint" />;
}

/** One control (its `<label>`, given as the child) with the hint that goes under it. */
export function Field({ hint, children }: { hint?: ReactNode; children: ReactNode }) {
	return (
		<div className="field">
			{children}
			{hint !== undefined && <Hint>{hint}</Hint>}
		</div>
	);
}

/** Text to copy as it is, such as a config shown once: read-only, monospaced, as wide as the page. */
export function CopyText({ label, text, rows }: { label: ReactNode; text: string; rows: number }) {
	return (
		<div className="field">
			<label>
				{label}
				<textarea className="copy-text" readOnly rows={rows} spellCheck={false} value={text} />
			</label>
		</div>
	);
}

/** A list of choices (checkboxes, radios, selects), scrolling when it's long. */
export function ChoiceList({ children }: { children: ReactNode }) {
	return <ul className="choices">{children}</ul>;
}

type VisuallyHiddenProps = Omit<HTMLAttributes<HTMLElement>, 'className'> & {
	/** A paragraph for a live region's text; a span inside a label or a heading. */
	as?: 'p' | 'span';
};

/** Text for screen readers alone: a control's name the layout already shows, or what was just done. */
export function VisuallyHidden({ as = 'span', ...props }: VisuallyHiddenProps) {
	return as === 'p' ? <p {...props} className="visually-hidden" /> : <span {...props} className="visually-hidden" />;
}

type ConnectionStatusProps = Omit<HTMLAttributes<HTMLElement>, 'className'> & {
	/** Marked on the left: `up` once the connection or the bot answers; `down` and `updated` when the reader may need to act. */
	state: 'checking' | 'up' | 'down' | 'updated';
	as?: 'p' | 'section';
	/** Where focus goes when what it held is gone (a deleted automation). */
	ref?: Ref<HTMLElement>;
};

/** Whether the bot, or a page's live connection to it, is reachable. */
export function ConnectionStatus({ state, as = 'p', ref, ...props }: ConnectionStatusProps) {
	const className = `status status-${state}`;
	return as === 'section' ? (
		<section {...props} ref={ref} className={className} />
	) : (
		<p {...props} ref={ref as Ref<HTMLParagraphElement>} className={className} />
	);
}

/** A table that scrolls sideways on its own, on a phone or with many columns, rather than the whole page. */
export function TableScroll({ children }: { children: ReactNode }) {
	return <div className="table-scroll">{children}</div>;
}
