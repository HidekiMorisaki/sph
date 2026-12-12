import { getPrisma } from '#lib/server/prisma.js';
import { failure } from '#lib/server/api/response.js';

export const apiKeyHour = 3_600_000;
export const apiKeyMinute = 60_000;

export function apiKeyWindow(now: Date, duration: number): Date {
	return new Date(Math.floor(now.getTime() / duration) * duration);
}

// Reuse one row per bucket and atomically admit exactly the configured number
// of concurrent requests in its current window. A stale request cannot reset it.
export async function consumeApiKeyWindow(bucket: string, windowStart: Date, limit: number) {
	const [row] = await getPrisma().$queryRaw<Array<{ count: number }>>`
		INSERT INTO api_key_request_windows (bucket, window_start, count) VALUES (${bucket}, ${windowStart}, 1)
		ON CONFLICT (bucket) DO UPDATE
		SET count=CASE WHEN api_key_request_windows.window_start < EXCLUDED.window_start
		              THEN 1 ELSE api_key_request_windows.count + 1 END,
		    window_start=EXCLUDED.window_start, updated_at=CURRENT_TIMESTAMP, deleted_at=NULL
		WHERE api_key_request_windows.window_start < EXCLUDED.window_start
		   OR (api_key_request_windows.window_start = EXCLUDED.window_start AND api_key_request_windows.count < ${limit})
		RETURNING count`;
	return row?.count;
}

export function apiKeyRateHeaders(limit: number, count: number, resetAt: number) {
	return {
		'X-RateLimit-Limit': String(limit),
		'X-RateLimit-Remaining': String(limit - count),
		'X-RateLimit-Reset': String(Math.floor(resetAt / 1000))
	};
}

export function apiKeyLimited(limit: number, resetAt: number) {
	const response = failure(429, 'API_KEY_RATE_LIMITED', 'Too many API key requests. Try again later.');
	response.headers.set('Retry-After', String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))));
	for (const [name, value] of Object.entries(apiKeyRateHeaders(limit, limit, resetAt))) response.headers.set(name, value);
	return response;
}

export function startApiKeyWindowMaintenance() {
	const timer = setInterval(() => {
		const now = new Date();
		const threshold = new Date(now.getTime() - 7 * 24 * apiKeyHour);
		void getPrisma().apiKeyRequestWindow.updateMany({
			where: { windowStart: { lt: threshold }, deletedAt: null },
			data: { deletedAt: now }
		}).catch(() => undefined);
	}, apiKeyHour);
	timer.unref();
}
