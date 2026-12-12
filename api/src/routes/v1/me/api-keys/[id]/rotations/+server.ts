import { managePersonalApiKey } from '#lib/server/auth/api-key-management.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = event => managePersonalApiKey(event, 'rotate');
