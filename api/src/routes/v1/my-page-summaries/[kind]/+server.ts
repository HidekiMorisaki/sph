import { myPageSummary } from '#lib/server/api/my-page.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request, locals, params }) => myPageSummary(request, locals, params.kind);
