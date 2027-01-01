import { myPagePreferences } from '#lib/server/api/my-page.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = myPagePreferences;
export const PUT: RequestHandler = myPagePreferences;
