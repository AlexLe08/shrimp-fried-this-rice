import { useEffect, useRef } from 'react';

/**
 * A question that replaces the button that asked it: focus moves to the
 * question's button when it opens, and back to the one that asked on
 * Cancel, as each unmounts the focused button. Returns the two refs.
 */
export function useConfirmFocus(confirming: boolean) {
	const askRef = useRef<HTMLButtonElement>(null);
	const confirmRef = useRef<HTMLButtonElement>(null);
	const wasConfirming = useRef(false);
	useEffect(() => {
		if (confirming) confirmRef.current?.focus();
		else if (wasConfirming.current) askRef.current?.focus();
		wasConfirming.current = confirming;
	}, [confirming]);
	return { askRef, confirmRef };
}
