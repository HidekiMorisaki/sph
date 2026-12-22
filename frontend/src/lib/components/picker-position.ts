// Fixed popovers are positioned in layout coordinates, even when a keyboard
// shortens or pans only the visual viewport.
export function pickerPosition(panel: HTMLElement, anchor: HTMLElement, calendar = false, above = false, end = false) {
	const viewport = window.visualViewport;
	const x = viewport?.offsetLeft ?? 0;
	const y = viewport?.offsetTop ?? 0;
	const available = viewport?.width ?? window.innerWidth;
	const bottom = y + (viewport?.height ?? window.innerHeight) - 8;
	const rect = anchor.getBoundingClientRect();
	const touch = window.matchMedia('(any-pointer: coarse)').matches;
	const edge = calendar && touch && available < 340 ? 4 : 8;
	const width = Math.min(calendar ? (touch ? 344 : 280) : rect.width, available - edge * 2);
	const maxHeight = Math.max(0, bottom - y - 8);
	const height = Math.min(panel.offsetHeight, maxHeight);
	const below = bottom - rect.bottom;
	const spaceAbove = rect.top - y - 8;
	const gap = calendar ? 6 : 4;
	const openAbove = (above && spaceAbove >= height) || (below < height && spaceAbove > below);
	const top = Math.max(y + 8, Math.min(openAbove ? rect.top - gap - height : rect.bottom + gap, bottom - height));
	const left = Math.max(x + edge, Math.min(end ? rect.right - width : rect.left, x + available - edge - width));
	return `position:fixed;top:${top}px;left:${left}px;right:auto;bottom:auto;width:${width}px;max-height:${maxHeight}px;margin:0;visibility:visible`;
}

export function trackPicker(panel: HTMLElement, reposition: () => void) {
	const observer = new ResizeObserver(reposition);
	observer.observe(panel);
	window.addEventListener('resize', reposition);
	window.addEventListener('scroll', reposition, true);
	window.visualViewport?.addEventListener('resize', reposition);
	window.visualViewport?.addEventListener('scroll', reposition);
	return () => {
		observer.disconnect();
		window.removeEventListener('resize', reposition);
		window.removeEventListener('scroll', reposition, true);
		window.visualViewport?.removeEventListener('resize', reposition);
		window.visualViewport?.removeEventListener('scroll', reposition);
	};
}
