import { getPrisma } from '../prisma';
import type { AuthenticatedUser } from '../auth/types';
import { hasPermissionOperation, hasScopedPermissionOperation } from '../auth/permissions';
import { requireOperationApi, writeAuditLog } from './admin';
import { lockSettings } from './settings-row';
import { searchBody } from './search-conditions';
import { success, throwApiError } from './response';
import { summaries } from './my-page-summaries';

type Card = keyof typeof summaries;
type Preferences = { schemaVersion: 1; revision: number; cards: Card[]; initial?: true };
const kinds = Object.keys(summaries) as Card[];
const isCard = (name: unknown): name is Card => typeof name === 'string' && Object.hasOwn(summaries, name);
const denied = () => throwApiError(403, 'PERMISSION_REQUIRED', 'Permission is required.');
const invalid = () => throwApiError(422, 'INVALID_MY_PAGE', 'Check the work card settings.');
const conflict = () => throwApiError(409, 'MY_PAGE_CONFLICT', 'Reload the work card settings.');

function availableCards(actor: AuthenticatedUser) {
	const has = (operation: string) => hasPermissionOperation(actor, operation);
	const allowed: Record<Card, boolean> = {
		today: has('schedule.read'),
		approvals: has('workflows.read') && has('workflows.approve'),
		tickets: has('projects.read'),
		recent: true,
		assets: has('books.read') || has('software.read') || hasScopedPermissionOperation(actor, 'assets.read', actor.branchId),
		unread: has('notifications.read')
	};
	return kinds.filter(kind => allowed[kind]);
}

function suggestions(defaultKey: string | null): Card[] {
	switch (defaultKey) {
		case 'general_user': return ['today', 'tickets', 'unread', 'recent'];
		case 'system_administrator':
		case 'business_administrator': return ['approvals', 'assets', 'today', 'unread'];
		case 'branch_administrator': return ['assets', 'approvals', 'today', 'unread'];
		case 'server_administrator': return ['assets', 'tickets', 'unread'];
		default: return ['today', 'unread', 'recent'];
	}
}

function validate(value: unknown, stored: boolean): Preferences {
	const reject = stored ? conflict : invalid;
	if (!value || typeof value !== 'object' || Array.isArray(value)) return reject();
	const { schemaVersion, revision, cards, initial } = value as Record<string, unknown>;
	if (schemaVersion !== 1 || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
		!Array.isArray(cards) || cards.length > kinds.length || !cards.every(isCard) || new Set(cards).size !== cards.length) return reject();
	if (stored && initial === true && !revision && !cards.length && Object.keys(value).length === 4) {
		return { schemaVersion, revision, cards, initial };
	}
	if (Object.keys(value).length !== 3 || (stored && revision === 0)) return reject();
	return { schemaVersion, revision, cards };
}

function authorize(request: Request, locals: App.Locals) {
	const actor = requireOperationApi(locals.user, 'widgets.read');
	if (!locals.session) denied();
	if (new URL(request.url).searchParams.size || (request.method === 'GET' && request.body)) invalid();
	return actor;
}

export async function myPagePreferences({ request, locals }: { request: Request; locals: App.Locals }) {
	const actor = authorize(request, locals);
	const available = availableCards(actor);
	const permitted = (card: Card) => available.includes(card);
	let input: Preferences | undefined;
	if (request.method === 'PUT') {
		requireOperationApi(actor, 'widgets.layout.update');
		if (request.headers.get('x-settings-owner') !== String(actor.id)) {
			throwApiError(409, 'SETTINGS_OWNER_CHANGED', 'The signed-in employee has changed.');
		}
		if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') invalid();
		input = validate(await searchBody(request, { drainOnOverflow: true }), false);
		if (!input.cards.every(permitted)) denied();
	}
	const employeeId = actor.id;
	return getPrisma().$transaction(async tx => {
		if (input) await lockSettings(tx, employeeId);
		const row = await tx.employeeSettings.findFirst({ where: { employeeId, deletedAt: null }, select: { myPagePreferences: true } });
		let current: Preferences = row?.myPagePreferences == null
			? { schemaVersion: 1, revision: 0, cards: [] } : validate(row.myPagePreferences, true);
		if (input) {
			if (input.revision !== current.revision || current.revision === Number.MAX_SAFE_INTEGER) conflict();
			// Keep hidden cards in their original slots without exposing their presence.
			const cards = [...input.cards];
			current.cards.forEach((card, index) => { if (!permitted(card)) cards.splice(index, 0, card); });
			current = { schemaVersion: 1, revision: current.revision + 1, cards };
			const saved = await tx.employeeSettings.update({
				where: { employeeId }, data: { myPagePreferences: current }, select: { id: true }
			});
			await writeAuditLog(tx, employeeId, 'update_my_page_settings', 'employee_settings', saved.id);
		}
		const role = current.initial && actor.roles.length === 1 ? await tx.role.findFirst({
			where: { id: actor.roles[0].id, deletedAt: null }, select: { defaultKey: true }
		}) : null;
		return success({ employeeId, schemaVersion: 1, revision: current.revision, cards: current.cards.filter(permitted),
			available, suggested: role ? suggestions(role.defaultKey).filter(permitted) : [] });
	});
}

export async function myPageSummary(request: Request, locals: App.Locals, kind: string) {
	const actor = authorize(request, locals);
	if (!isCard(kind)) throwApiError(404, 'NOT_FOUND', 'Not found.');
	if (!availableCards(actor).includes(kind)) denied();
	const asOf = new Date();
	const data = await getPrisma().$transaction(tx => summaries[kind](tx, actor, asOf), { isolationLevel: 'RepeatableRead' });
	return success({ kind, employeeId: actor.id, asOf, ...data });
}
