import { revokeEmployeeApiKey } from '#lib/server/auth/api-key-management.js';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = revokeEmployeeApiKey;
