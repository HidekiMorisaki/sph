// Private Unix-socket transport for the native LDAP authorization gate.
import { createServer } from 'node:net';
import { readFile, stat, chmod } from 'node:fs/promises';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const resource = '/v1/ldap-authorizations';

function encodePolicy(data) {
	const parts=[];
	function text(value,maximum) {
		if(typeof value!=='string' || !value.length || value.includes('\0'))throw new Error();
		const bytes=Buffer.from(value);
		if(bytes.length>maximum)throw new Error();
		const length=Buffer.alloc(2);length.writeUInt16BE(bytes.length);parts.push(length,bytes);
	}
	text(data.policyRevision,128);text(data.searchBaseDn,4096);text(data.directoryBaseDn,4096);
	const sets=[data.publicAttributes];
	if(JSON.stringify(data.maximumAttributes)!==JSON.stringify(data.publicAttributes))sets.push(data.maximumAttributes);
	parts.push(Buffer.from([sets.length]));
	for(const attributes of sets) {
		if(!Array.isArray(attributes) || !attributes.length || attributes.length>128)throw new Error();
		parts.push(Buffer.from([attributes.length]));
		for(const attribute of attributes) {
			if(typeof attribute!=='string' || !/^(?:[A-Za-z][A-Za-z0-9-]*|[0-9]+(?:\.[0-9]+)+)(?:;[A-Za-z0-9-]+)*$/.test(attribute))throw new Error();
			text(attribute,256);
		}
	}
	const body=Buffer.concat(parts);
	if(body.length>8192)throw new Error();
	const prefix=Buffer.alloc(5);prefix[0]=1;prefix.writeUInt32BE(body.length,1);
	return Buffer.concat([prefix,body]);
}

export async function startAuthorizationBridge({ socketPath, apiOrigin, keyFile }) {
	const origin = new URL(apiOrigin);
	if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Invalid LDAP authorization origin.');
	if (!socketPath.startsWith('/') || socketPath.includes('\0')) throw new Error('Invalid LDAP authorization socket.');
	const server = createServer(socket => {
		let buffer = Buffer.alloc(0);
		let dispatched = false;
		socket.setTimeout(5000, () => socket.destroy());
		socket.on('error', () => {});
		socket.on('data', chunk => {
			if (dispatched) { socket.destroy(); return; }
			buffer = Buffer.concat([buffer, chunk]);
			if (buffer.length > 8196) { socket.destroy(); return; }
			if (buffer.length < 4) return;
			const length = buffer.readUInt32BE();
			if (length < 1 || length > 8192 || buffer.length > length + 4) { socket.destroy(); return; }
			if (buffer.length !== length + 4) return;
			dispatched = true;
			void authorize(buffer.subarray(4)).then(result => {
				if (!socket.destroyed) socket.end(Buffer.isBuffer(result)?result:Buffer.from([result?1:0]));
			}).catch(() => { if (!socket.destroyed) socket.end(Buffer.from([0])); });
		});
	});

	async function authorize(body) {
		let key;
		let replyKey;
		try {
			const input=JSON.parse(body.toString('utf8'));
			const metadata = await stat(keyFile);
			if (!metadata.isFile() || metadata.size > 4096 || (metadata.mode & 0o077) !== 0) return false;
			const material = JSON.parse(await readFile(keyFile, 'utf8'));
			if (!/^[A-Za-z0-9_-]{1,64}$/.test(material.keyId) || !/^[A-Za-z0-9_-]{43}$/.test(material.secret)) return false;
			key = Buffer.from(material.secret, 'base64url');
			if (key.length !== 32) return false;
			const timestamp = Date.now();
			const nonce = randomUUID();
			const signature = createHmac('sha256', key).update('POST\n' + resource + '\n' + timestamp + '\n' + nonce + '\n').update(body).digest('base64url');
			replyKey = createHmac('sha256', key).update('sph:ldap:response:v1').digest();
			const response = await fetch(new URL(resource, origin), {
				method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000),
				headers: { authorization: 'SPH-LDAP ' + material.keyId + '.' + timestamp + '.' + nonce + '.' + signature, 'content-type': 'application/json' },
				body
			});
			if (response.status !== 200 || !response.body) return false;
			const chunks = [];
			let size = 0;
			for await (const chunk of response.body) {
				size += chunk.byteLength;
				if (size > 8192) { await response.body.cancel().catch(() => {}); return false; }
				chunks.push(chunk);
			}
			const bytes = Buffer.concat(chunks);
			const received = response.headers.get('x-sph-ldap-response-signature') ?? '';
			if (!/^[A-Za-z0-9_-]{43}$/.test(received)) return false;
			const expected = createHmac('sha256', replyKey).update(nonce + '\n200\n').update(bytes).digest();
			const actual = Buffer.from(received, 'base64url');
			if (actual.toString('base64url')!==received || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
			const envelope = JSON.parse(bytes.toString('utf8'));
			const allowed=envelope.status === 'success' && envelope.responseCode === 200 && envelope.data?.allowed === true;
			return allowed && input.policy===true?encodePolicy(envelope.data):allowed;
		} catch { return false; }
		finally { key?.fill(0); replyKey?.fill(0); }
	}
	await new Promise((ready, fail) => { server.once('error', fail); server.listen(socketPath, ready); });
	await chmod(socketPath, 0o600);
	return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.umask(0o077);
	try {
		const server = await startAuthorizationBridge({
			socketPath: process.env.SPH_LDAP_GATE_SOCKET ?? '/run/sph-ldap/authorization.sock',
			apiOrigin: process.env.SPH_LDAP_API_ORIGIN,
			keyFile: process.env.SPH_LDAP_MACHINE_KEY_FILE
		});
		process.once('SIGTERM', () => server.close());
		process.once('SIGINT', () => server.close());
	} catch { process.stderr.write('LDAP authorization bridge could not start.\n'); process.exitCode = 1; }
}
