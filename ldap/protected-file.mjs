import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export async function readProtectedFile(file, maximum, owner) {
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const metadata = await handle.stat();
		if (!metadata.isFile() || metadata.nlink !== 1 || metadata.size === 0 || metadata.size > maximum ||
			(owner !== undefined && (metadata.uid !== owner || (metadata.mode & 0o077) !== 0))) {
			throw Error('LDAP configuration requires regular files and private service ownership.');
		}
		const bytes = Buffer.alloc(metadata.size + 1);
		let length = 0;
		while (length < bytes.length) {
			const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
			if (!bytesRead) break;
			length += bytesRead;
		}
		const after = await handle.stat();
		if (length !== metadata.size || after.mtimeMs !== metadata.mtimeMs || after.ctimeMs !== metadata.ctimeMs) {
			throw Error('LDAP configuration changed while being read.');
		}
		return bytes.subarray(0, length);
	} finally { await handle.close(); }
}
