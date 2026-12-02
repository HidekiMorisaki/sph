import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { throwApiError } from '#lib/server/api/response.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const HEADER = /^SPH-LDAP ([a-zA-Z0-9_-]{1,64})\.([0-9]{13})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/;
export const LDAP_MACHINE_WINDOW_MS = 30000;
export const LDAP_AUTHORIZATION_PATH = '/v1/ldap-authorizations';

function unauthorized(): never {
	return throwApiError(401, 'MACHINE_AUTHENTICATION_REQUIRED', 'Machine authentication is required.');
}

export async function authenticateLdapMachine(request: Request) {
	const url = new URL(request.url);
	if (request.method !== 'POST' || url.pathname !== LDAP_AUTHORIZATION_PATH || url.search) unauthorized();
	const match = HEADER.exec(request.headers.get('authorization') ?? '');
	if (!match || !UUID.test(match[3])) unauthorized();
	const timestamp = Number(match[2]);
	if (Math.abs(Date.now() - timestamp) > LDAP_MACHINE_WINDOW_MS) unauthorized();
	const contentLength = request.headers.get('content-length');
	if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > 8192)) unauthorized();
	// Read a bounded stream even when Content-Length is absent or inaccurate.
	const reader = request.body?.getReader();
	if (!reader) unauthorized();
	const chunks: Uint8Array[] = [];
	let size = 0;
	let expired = false;
	const deadline = setTimeout(() => { expired = true; void reader.cancel().catch(() => {}); }, 2000);
	try {
		for (;;) {
			const part = await reader.read();
			if (part.done) break;
			size += part.value.byteLength;
			if (size > 8192) { await reader.cancel(); unauthorized(); }
			chunks.push(part.value);
		}
	} catch { unauthorized(); }
	finally { clearTimeout(deadline); }
	if (expired) unauthorized();
	const body = Buffer.concat(chunks);
	let key: Buffer;
	try {
		const path = process.env.SPH_LDAP_MACHINE_KEY_FILE;
		if (!path) unauthorized();
		const metadata = await stat(path);
		if (!metadata.isFile() || metadata.size > 4096 || process.platform !== 'win32' && (metadata.mode & 0o077) !== 0) unauthorized();
		const material = JSON.parse(await readFile(path, 'utf8')) as { keyId?: unknown; secret?: unknown };
		if (typeof material.keyId !== 'string' || !KEY_ID.test(material.keyId) || material.keyId !== match[1] || typeof material.secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(material.secret)) unauthorized();
		key = Buffer.from(material.secret, 'base64url');
		if (key.length !== 32) unauthorized();
	} catch { unauthorized(); }
	const expected = createHmac('sha256', key).update('POST\n' + LDAP_AUTHORIZATION_PATH + '\n' + match[2] + '\n' + match[3] + '\n').update(body).digest();
	const replyKey = createHmac('sha256', key).update('sph:ldap:response:v1').digest();
	key.fill(0);
	const supplied = Buffer.from(match[4], 'base64url');
	if (supplied.toString('base64url') !== match[4] || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { replyKey.fill(0); unauthorized(); }
	return { requestKey: match[3], keyId: match[1], timestamp, body, replyKey };
}

export async function signLdapMachineResponse(authentication: { requestKey: string; replyKey: Buffer }, response: Response) {
	const body = Buffer.from(await response.clone().arrayBuffer());
	const signature = createHmac('sha256', authentication.replyKey).update(authentication.requestKey + '\n' + response.status + '\n').update(body).digest('base64url');
	response.headers.set('x-sph-ldap-response-signature', signature);
	return response;
}
