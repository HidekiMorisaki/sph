import { getContext, setContext } from 'svelte';

// The header survives route changes. It owns the pending detail confirmation
// and receipt even when the link came from a page that has since unmounted.
type Link = { id: number; href: string };
class NotificationLinks {
	open?: (event: MouseEvent, owner: number, link: Link) => void;
	revision = $state(0);
}
const context = Symbol('notification links');
export function provideNotificationLinks() {
	setContext(context, new NotificationLinks());
}
export function notificationLinks() {
	return getContext<NotificationLinks>(context);
}
