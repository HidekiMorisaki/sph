const tabbable = 'button, a[href], input, select, textarea, [contenteditable=true], [tabindex]';

export function isTopDialog(dialog: HTMLDialogElement | undefined): dialog is HTMLDialogElement {
  if (!dialog?.open || !dialog.checkVisibility() || dialog.closest('[inert]')) return false;
  const visible = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')]
    .filter(candidate => candidate.checkVisibility() && !candidate.closest('[inert]'));
  return (visible.filter(candidate => candidate.matches(':modal')).at(-1)
    ?? visible.filter(candidate => !candidate.hasAttribute('data-side-detail')).at(-1)
    ?? visible.at(-1)) === dialog;
}

export function containDialogTab(event: KeyboardEvent, dialog: HTMLDialogElement) {
  if (event.defaultPrevented || event.key !== 'Tab') return;
  const stops = [...dialog.querySelectorAll<HTMLElement>(tabbable)].filter(element =>
    element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[inert]') &&
    element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible');
  const focus = document.activeElement;
  const first = stops[0];
  const last = stops.at(-1);
  if (!first || !dialog.contains(focus) || focus === dialog ||
      (event.shiftKey ? focus === first : focus === last)) {
    event.preventDefault();
    // Wrapping can land outside the visible part of a scrollable dialog.
    ((event.shiftKey ? last : first) ?? dialog).focus();
  }
}
