import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt=promisify(scryptCallback);

export async function hashPassword(password: string): Promise<string> {
	const salt = randomBytes(16).toString('base64url');
	const derivedKey = (await scrypt(password, salt, 64)) as Buffer;
	return `scrypt$${salt}$${derivedKey.toString('base64url')}`;
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
	const [algorithm, salt, encodedKey] = passwordHash.split('$');
	if (algorithm !== 'scrypt' || !salt || !encodedKey) {
		return false;
	}

	const expectedKey = Buffer.from(encodedKey, 'base64url');
	const actualKey = (await scrypt(password, salt, expectedKey.length)) as Buffer;
	return actualKey.length === expectedKey.length && timingSafeEqual(actualKey, expectedKey);
}
