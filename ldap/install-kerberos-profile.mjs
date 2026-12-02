import { randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { configuredKerberosProfile } from './kerberos-profile.mjs';
import { readProtectedFile } from './protected-file.mjs';
import { checkKerberosKeytab } from './kerberos.mjs';

const directory = '/run/sph-ldap-engine';
const profileFile = join(directory, 'kerberos.json');
const inputDirectory = '/kerberos-input';

async function writePrivate(file, bytes, owner) {
	const handle = await open(file, 'wx', 0o600);
	try {
		await handle.writeFile(bytes);
		await handle.chown(owner.uid, owner.gid);
		await handle.sync();
	} finally { await handle.close(); }
}

async function syncDirectory() {
	const handle = await open(directory, 'r');
	try { await handle.sync(); }
	finally { await handle.close(); }
}

async function install() {
	const owner = await lstat(directory);
	if (!owner.isDirectory() || owner.uid === 0 || (owner.mode & 0o077) !== 0) {
		throw Error('The protected LDAP engine configuration volume must be initialized.');
	}
	const configuration = JSON.parse(await readProtectedFile(join(directory, 'runtime.json'), 65536, owner.uid));
	const input = JSON.parse(await readProtectedFile(join(inputDirectory, 'profile.json'), 16384));
	if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['realm', 'kdcs'].includes(key))) {
		throw Error('Invalid Kerberos installation input.');
	}
	const id = randomUUID();
	const profile = { version: 1, realm: input.realm, kdcs: input.kdcs, keytab: 'kerberos-' + id + '.keytab' };
	const { kerberos } = configuredKerberosProfile(configuration, profileFile, profile);
	const keytab = kerberos.keytabFile;
	const nextProfile = join(directory, '.kerberos-' + id + '.json');
	const bytes = await readProtectedFile(join(inputDirectory, 'ldap.keytab'), 1024 * 1024);
	let published = false;
	try {
		await writePrivate(keytab, bytes, owner);
		checkKerberosKeytab(keytab, kerberos.servicePrincipal);
		await writePrivate(nextProfile, JSON.stringify(profile) + '\n', owner);
		await syncDirectory();
		await rename(nextProfile, profileFile);
		published = true;
		await syncDirectory();
	} finally {
		bytes.fill(0);
		if (!published) {
			await unlink(nextProfile).catch(() => {});
			await unlink(keytab).catch(() => {});
		}
	}
}

try {
	const operation = process.argv[2];
	if (process.getuid() !== 0 || process.argv.length !== 3 || !['install', 'disable'].includes(operation)) throw Error();
	if (operation === 'install') {
		await install();
		console.log('Kerberos profile installed. Restart the LDAP service to activate it.');
	} else {
		try { await unlink(profileFile); }
		catch (error) { if (error.code !== 'ENOENT') throw error; }
		await syncDirectory();
		console.log('Kerberos profile disabled. Restart the LDAP service to apply it.');
	}
} catch {
	console.error('The external Kerberos profile could not be updated.');
	process.exitCode = 1;
}
