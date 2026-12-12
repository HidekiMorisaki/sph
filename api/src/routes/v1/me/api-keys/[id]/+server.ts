import { managePersonalApiKey } from '#lib/server/auth/api-key-management.js';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = event => managePersonalApiKey(event, 'revoke');
