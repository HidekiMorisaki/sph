import { listPreferences } from '#lib/server/api/list-preferences.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event => listPreferences(event, 'projects');
export const PUT: RequestHandler = GET;
