import { isIP } from 'node:net';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { getPrisma } from '#lib/server/prisma.js';

type TransportEvent = Pick<RequestEvent, 'url' | 'request' | 'getClientAddress'>;

function privateIPv4(address: string): boolean {
	const ip = address.replace(/^::ffff:/i, '');
	if (isIP(ip) !== 4) return false;
	const [first, second] = ip.split('.').map(Number);
	return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

export function internalApiKeyHttpApproval({ url, request, getClientAddress }: TransportEvent) {
	if (process.env.SPH_API_TRUST_GATEWAY !== '1' || process.env.GATEWAY_TLS_MODE !== 'internal-http' ||
		url.protocol !== 'http:' || url.origin !== process.env.ORIGIN || !privateIPv4(url.hostname) ||
		process.env.SPH_API_HTTP_PUBLISH !== `${url.hostname}:${url.port || '80'}:80`) return null;

	const forwardedHost = request.headers.get('x-forwarded-host');
	if (request.headers.get('x-forwarded-proto') !== 'http' ||
		!(forwardedHost === url.host || !url.port && forwardedHost === `${url.hostname}:80`)) return null;
	// Other services share the bridge. Only the Caddy proxy and API have this proof.
	const expected = process.env.SPH_API_KEY_GATEWAY_PROOF ?? '';
	const proof = request.headers.get('x-sph-api-key-transport') ?? '';
	if (!/^[A-Za-z0-9_-]{43}$/.test(expected) || !/^[A-Za-z0-9_-]{43}$/.test(proof) ||
		!timingSafeEqual(Buffer.from(expected), Buffer.from(proof))) return null;
	try {
		return privateIPv4(getClientAddress()) ? {
			internalHttpOrigin: url.origin,
			gatewayFingerprint: createHash('sha256').update(expected).digest('hex')
		} : null;
	} catch {
		return null;
	}
}

export async function apiKeyTransportAllowed(event: TransportEvent): Promise<boolean> {
	const { url, request } = event;
	// The Compose API has no published port. Caddy overwrites X-Forwarded-Proto
	// with the client transport regardless of the adapter's configured ORIGIN.
	const behindGateway = process.env.SPH_API_TRUST_GATEWAY === '1';
	const scheme = behindGateway ? request.headers.get('x-forwarded-proto') : 'http';
	if (scheme === 'https' && url.protocol === 'https:') return true;
	const internalApproval = internalApiKeyHttpApproval(event);
	if (internalApproval) {
		return Boolean(await getPrisma().apiKeySetting.findFirst({
			where: { key: 'main', deletedAt: null, ...internalApproval }, select: { id: true }
		}));
	}
	if (scheme !== 'http' || url.protocol !== 'http:' || process.env.GATEWAY_TLS_MODE !== 'local' ||
		!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return false;
	return behindGateway
		? /^(?:127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}:80$/.test(process.env.SPH_API_HTTP_PUBLISH ?? '')
		: ['localhost', '127.0.0.1', '::1'].includes(process.env.HOST ?? '');
}
