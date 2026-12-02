import { readProtectedFile } from './protected-file.mjs';
import { dirname, join } from 'node:path';
import { validateKerberosConfiguration } from './kerberos.mjs';

const KEYTAB_NAME = /^kerberos-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.keytab$/u;

export function configuredKerberosProfile(configuration, file, profile) {
	if (!profile || typeof profile !== 'object' || Array.isArray(profile) || profile.version !== 1 ||
		Object.keys(profile).some(key => !['version', 'realm', 'kdcs', 'keytab'].includes(key)) ||
		typeof profile.keytab !== 'string' || !KEYTAB_NAME.test(profile.keytab) || configuration.kerberos) {
		throw Error('Invalid managed Kerberos profile.');
	}
	const hostname = configuration.hostname ?? 'localhost';
	const kerberos = { realm: profile.realm, hostname, servicePrincipal: 'ldap/' + hostname + '@' + profile.realm,
		keytabFile: join(dirname(file), profile.keytab), replayDirectory: join(configuration.dataDirectory, 'kerberos-replay'), kdcs: profile.kdcs };
	validateKerberosConfiguration(kerberos);
	return { ...configuration, realm: kerberos.realm, kerberos };
}

export async function readKerberosProfile(configuration, file) {
	if (!file) return configuration;
	let bytes;
	try { bytes = await readProtectedFile(file, 16384, process.getuid()); }
	catch (error) {
		if (error.code === 'ENOENT') return configuration;
		throw error;
	}
	return configuredKerberosProfile(configuration, file, JSON.parse(bytes));
}
