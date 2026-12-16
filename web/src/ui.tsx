import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

/**
 * The shared pieces every `/app` page is built from (the plan's P1), styled
 * by `app.css`'s custom properties. Each renders the element a page wrote by
 * hand before, so headings, labels and live regions read as they did.
 */

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className'> & {
	// Required: a button inside a form submits it unless it says otherwise.
	type: 'button' | 'submit';
	/** For an action that deletes or takes something away, on the button that confirms it. */
	kind?: 'danger';
};

export function Button({ kind, ...props }: ButtonProps) {
	return <button {...props} className={kind === 'danger' ? 'button-danger' : undefined} />;
}

type NoticeProps = Omit<HTMLAttributes<HTMLElement>, 'className'> & {
	/** Unmarked for information; `saved` once a change is saved; `problem` for anything that needs the reader. */
	kind?: 'saved' | 'problem';
	/** A section for a notice holding more than a sentence (paragraphs, a button). */
	as?: 'p' | 'section';
};

export function Notice({ kind, as = 'p', ...props }: NoticeProps) {
	const className = kind ? `notice notice-${kind}` : 'notice';
	return as === 'section' ? <section {...props} className={className} /> : <p {...props} className={className} />;
}

/** A part of a page under its own heading, which names it for screen readers. */
export function PageSection({
	headingId,
	title,
	children,
}: {
	headingId: string;
	title: ReactNode;
	children: ReactNode;
}) {
	return (
		<section aria-labelledby={headingId} className="section">
			<h2 id={headingId}>{title}</h2>
			{children}
		</section>
	);
}

/** One control (its `<label>`, given as the child) with the hint that goes under it. */
export function Field({ hint, children }: { hint?: ReactNode; children: ReactNode }) {
	return (
		<div className="field">
			{children}
			{hint !== undefined && <p className="hint">{hint}</p>}
		</div>
	);
}
