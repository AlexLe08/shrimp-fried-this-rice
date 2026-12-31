import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useConfirmFocus } from '../src/useConfirmFocus.ts';

afterEach(cleanup);

function Question() {
	const [confirming, setConfirming] = useState(false);
	const { askRef, confirmRef } = useConfirmFocus(confirming);
	return confirming ? (
		<>
			<button ref={confirmRef} type="button">
				Yes, delete
			</button>
			<button type="button" onClick={() => setConfirming(false)}>
				Cancel
			</button>
		</>
	) : (
		<button ref={askRef} type="button" onClick={() => setConfirming(true)}>
			Delete
		</button>
	);
}

describe('useConfirmFocus', () => {
	it("doesn't move focus when the page opens", () => {
		render(<Question />);
		expect(document.activeElement).toBe(document.body);
	});

	it("moves focus to the question's button, then back to the one that asked on Cancel", () => {
		render(<Question />);
		fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Yes, delete' }));
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
	});
});
