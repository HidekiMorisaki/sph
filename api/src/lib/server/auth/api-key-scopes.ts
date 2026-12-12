import { parseTicketCode, projectCodePattern } from '../projects/codes.ts';

export const apiKeyResources = ['employees', 'it-assets', 'books', 'projects', 'tickets'] as const;
export type ApiKeyResource = typeof apiKeyResources[number];
export type ApiKeyWriteOperation = 'create' | 'update' | 'delete';
export type ApiKeyWriteScope = `${ApiKeyResource}:${ApiKeyWriteOperation}` | 'it-assets:credentials.write' | 'books:purchases.write';

export function isApiKeyResource(value: unknown): value is ApiKeyResource {
	return apiKeyResources.some(resource => resource === value);
}

const writeOperations = ['create', 'update', 'delete'] as const;
const writeScopes = new Set<ApiKeyWriteScope>([
	...apiKeyResources.flatMap(resource => writeOperations.map(operation => `${resource}:${operation}` as const)),
	'it-assets:credentials.write', 'books:purchases.write'
]);

function isApiKeyWriteScope(value: unknown): value is ApiKeyWriteScope {
	return typeof value === 'string' && writeScopes.has(value as ApiKeyWriteScope);
}

export function parseApiKeyWriteScopes(value: unknown, resources: readonly ApiKeyResource[]): ApiKeyWriteScope[] | null {
	if (value === undefined) return [];
	if (!Array.isArray(value) || value.length > writeScopes.size || new Set(value).size !== value.length) return null;
	if (!value.every(isApiKeyWriteScope)) return null;
	return value.every(scope => resources.some(resource => scope.startsWith(`${resource}:`))) ? value : null;
}

const collectionRoutes = new Map<string, ApiKeyResource>([
	['/v1/employees', 'employees'], ['/v1/it-assets', 'it-assets'], ['/v1/book-titles', 'books'],
	['/v1/book-copies', 'books'], ['/v1/projects', 'projects']
]);
const detailRoutes = new Map<string, ApiKeyResource>([
	['/v1/employees/[id]', 'employees'], ['/v1/it-assets/[id]', 'it-assets'],
	['/v1/book-titles/[id]', 'books'], ['/v1/book-copies/[id]', 'books']
]);

function positiveId(value: string | undefined): boolean {
	return value !== undefined && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647;
}

type RouteScope = { resource: ApiKeyResource; writeScope?: ApiKeyWriteScope };

function resourceScope(method: string, resource: ApiKeyResource, collection: boolean): RouteScope | undefined {
	if (method === 'GET') return { resource };
	if (collection && method === 'POST') return { resource, writeScope: `${resource}:create` };
	if (!collection && method === 'PATCH') return { resource, writeScope: `${resource}:update` };
	if (!collection && method === 'DELETE') return { resource, writeScope: `${resource}:delete` };
}

export function apiKeyRouteScope(method: string, route: string | null, params: Partial<Record<string, string>>): RouteScope | undefined {
	if (route === null) return;
	const collection = collectionRoutes.get(route);
	if (collection) return resourceScope(method, collection, true);
	const detail = detailRoutes.get(route);
	if (detail && positiveId(params.id)) return resourceScope(method, detail, false);
	if (route === '/v1/it-assets/[id]/credentials/[type]' && positiveId(params.id) && (method === 'PUT' || method === 'DELETE')) {
		return { resource: 'it-assets', writeScope: 'it-assets:credentials.write' };
	}
	if (route !== '/v1/projects/[...path]') return;

	const parts = params.path?.split('/') ?? [];
	const [project, child, ticket] = parts;
	if (!project || !(positiveId(project) || projectCodePattern.test(project))) return;
	if (parts.length === 1) return resourceScope(method, 'projects', false);
	if (child !== 'tickets') return;
	if (parts.length === 2) return resourceScope(method, 'tickets', true);
	if (parts.length === 3 && ticket && (positiveId(ticket) || parseTicketCode(ticket))) return resourceScope(method, 'tickets', false);
}
