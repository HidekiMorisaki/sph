import { listPersonalApiKeys, managePersonalApiKey } from '#lib/server/auth/api-key-management.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = listPersonalApiKeys;
export const POST: RequestHandler = event => managePersonalApiKey(event, 'issue');
