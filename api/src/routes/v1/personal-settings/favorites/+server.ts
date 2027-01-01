import { favorites } from '#lib/server/api/favorites.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = favorites;
export const PATCH: RequestHandler = favorites;
