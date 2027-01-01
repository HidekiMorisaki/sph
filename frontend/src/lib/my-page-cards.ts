import { notificationDestination } from './notification-destination.js';

const kinds = ['today', 'approvals', 'tickets', 'recent', 'assets', 'unread'] as const;
export type Card = typeof kinds[number];
export type Preferences = {
	employeeId: number;
	schemaVersion: 1;
	revision: number;
	cards: Card[];
	available: Card[];
	suggested: Card[];
};
export function validPreferences(value: Preferences) {
	const { schemaVersion, revision, cards, available, suggested } = value;
	const validList = (list: Card[]) => Array.isArray(list) && new Set(list).size === list.length &&
		list.every(kind => kinds.includes(kind));
	return schemaVersion === 1 && Number.isSafeInteger(revision) && revision >= 0 &&
		validList(available) && validList(cards) && validList(suggested) &&
		[...cards, ...suggested].every(kind => available.includes(kind));
}

type Excerpt<T> = { total: number; items: T[] };
type Ticket = { code: string; title: string; dueDate: string };
type Due<T> = { date: string; overdue: number; upcoming: number; items: (T & { dueDate: string })[] };
export type Summary = { employeeId: number; asOf: string } & (
	| { kind: 'today'; date: string } & Excerpt<{
		occurrenceKey: string; title: string; startsAt: string; endsAt: string;
		allDay: boolean; meeting: boolean; rooms: string[];
	}>
	| { kind: 'approvals' } & Excerpt<{ requestKey: string; title: string; updatedAt: string }>
	| { kind: 'tickets'; date: string; weekEnd: string; overdue: Excerpt<Ticket>; today: Excerpt<Ticket>; thisWeek: Excerpt<Ticket> }
	| { kind: 'recent'; recent: string[] }
	| {
		kind: 'assets';
		books?: Due<{ copyCode: string; title: string }>;
		contracts?: Due<{ contractId: number; productName: string }>;
		assignments?: { date: string; unassigned: number };
	}
	| { kind: 'unread' } & Excerpt<{ id: number; type: string; title: string; createdAt: string; href: string }>
);

export function validSummary(kind: Card, data: Summary) {
	if (kind !== data.kind || !Number.isFinite(Date.parse(data.asOf))) return false;
	switch (data.kind) {
		case 'unread': return data.items.every(item => notificationDestination(item.href) === item.href && !!item.href);
		case 'recent': return Array.isArray(data.recent);
		case 'today': return data.items.every(item => Array.isArray(item.rooms) &&
			Number.isFinite(Date.parse(item.startsAt)) && Number.isFinite(Date.parse(item.endsAt)));
		case 'approvals': return Array.isArray(data.items);
		case 'tickets': return [data.overdue, data.today, data.thisWeek].every(group => Array.isArray(group.items));
		case 'assets': return !!(data.books || data.contracts || data.assignments) &&
			(!data.books || Array.isArray(data.books.items)) && (!data.contracts || Array.isArray(data.contracts.items));
	}
}

// Date-only book and assignment boundaries use JST. Contracts use UTC.
// The personal calendar can change day at a third, independent instant.
export function daySignature(timeZone: string) {
	const now = new Date();
	return [...new Set([timeZone, 'Asia/Tokyo', 'UTC'])]
		.map(zone => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now)).join('|');
}
