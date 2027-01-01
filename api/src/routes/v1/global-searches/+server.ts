import { globalSearch, globalSearchTargets, type GlobalSearch } from '#lib/server/api/global-search.js';
import { DEFAULT_LIMIT, MAX_LIMIT } from '#lib/server/api/query.js';
import { invalidSearch, searchBody } from '#lib/server/api/search-conditions.js';
import { success, throwApiError } from '#lib/server/api/response.js';
import type { RequestHandler } from './$types';

function parseQuery(body: Record<string, unknown>): GlobalSearch {
	const fields = ['keyword', 'targets', 'offset', 'limit', 'sortBy', 'sortOrder'];
	if (Object.keys(body).some(key => !fields.includes(key))) invalidSearch('body');
	const { keyword, targets = globalSearchTargets, offset = 0, limit = DEFAULT_LIMIT, sortBy = 'code', sortOrder = 'asc' } = body;
	if (typeof keyword !== 'string' || !keyword.trim() || keyword.trim().length > 500 || keyword.includes('\0')) invalidSearch('keyword');
	if (!Array.isArray(targets) || !targets.length || targets.length > globalSearchTargets.length ||
		new Set(targets).size !== targets.length || targets.some(target => !globalSearchTargets.includes(target))) invalidSearch('targets');
	if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) invalidSearch('offset');
	if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) invalidSearch('limit');
	if (sortBy !== 'code' && sortBy !== 'name') invalidSearch('sortBy');
	if (sortOrder !== 'asc' && sortOrder !== 'desc') invalidSearch('sortOrder');
	return { keyword: keyword.trim(), targets, offset, limit, sortBy, sortOrder };
}

export const POST: RequestHandler = async ({ locals, request, url }) => {
	if (!locals.session || !locals.user) throwApiError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');
	if (url.search) invalidSearch('query');
	const query = parseQuery(await searchBody(request, { drainOnOverflow: true }));
	return success(await globalSearch(locals.user, query));
};
