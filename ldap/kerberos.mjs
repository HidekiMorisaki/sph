import { execFileSync } from 'node:child_process';
import { stat, mkdir, mkdtemp, writeFile, readdir, symlink, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { isIP } from 'node:net';

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const REALM = /^(?=.{1,255}$)[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

async function privatePath(path, directory) {
	const item = await stat(path);
	if ((directory ? !item.isDirectory() : !item.isFile()) || (item.mode & 0o077) !== 0
		|| item.uid !== process.getuid() || !directory && (item.size === 0 || item.size > 1024 * 1024)) {
		throw new Error('Kerberos files require private service-owned permissions.');
	}
}

export function validateKerberosConfiguration(configuration) {
	const { realm, hostname, servicePrincipal, keytabFile, replayDirectory, kdcs } = configuration;
	if (typeof realm !== 'string' || !REALM.test(realm) || typeof hostname !== 'string' || !HOSTNAME.test(hostname)
		|| servicePrincipal !== 'ldap/' + hostname + '@' + realm || typeof keytabFile !== 'string' || !keytabFile.startsWith('/') || keytabFile.includes('\0')
		|| typeof replayDirectory !== 'string' || !replayDirectory.startsWith('/') || replayDirectory.includes('\0')
		|| !Array.isArray(kdcs) || kdcs.length < 1 || kdcs.length > 8 || kdcs.some(kdc => !kdc || typeof kdc !== 'object'
			|| typeof kdc.host !== 'string' || !HOSTNAME.test(kdc.host) && !isIP(kdc.host) || !Number.isInteger(kdc.port) || kdc.port < 1 || kdc.port > 65535)) {
		throw new Error('Invalid external Kerberos configuration.');
	}
}

export function checkKerberosKeytab(keytabFile, servicePrincipal) {
	try {
		execFileSync('/usr/local/bin/sph-keytab-check', [keytabFile, servicePrincipal], { stdio:'ignore',timeout:3000 });
	} catch { throw new Error('The keytab does not provide the configured LDAP service principal.'); }
}

// The caller passes these variables to slapd after successful configuration.
export async function prepareKerberos(configuration, runtimeParent) {
	validateKerberosConfiguration(configuration);
	const { realm, servicePrincipal, keytabFile, replayDirectory, kdcs } = configuration;
	await privatePath(keytabFile, false);
	await privatePath(runtimeParent, true);
	await privatePath(replayDirectory, true);
	checkKerberosKeytab(keytabFile, servicePrincipal);
	const directory = await mkdtemp(join(runtimeParent, 'kerberos-'));
	try {
		const plugins = join(directory, 'sasl2');
		await mkdir(plugins, { mode:0o700 });
		for (const source of ['/usr/local/lib/sasl2','/usr/local/lib/sasl2-kerberos']) {
			for (const file of await readdir(source)) {
				if (source.endsWith('-kerberos') && !file.startsWith('libgssapiv2')) continue;
				await symlink(join(source,file),join(plugins,file));
			}
		}
		const config = join(directory, 'krb5.conf');
		await writeFile(config, '[libdefaults]\n default_realm = '+realm+'\n dns_lookup_kdc = false\n dns_lookup_realm = false\n dns_canonicalize_hostname = false\n rdns = false\n[realms]\n '+realm+' = {\n'
			+kdcs.map(kdc=>'  kdc = '+(isIP(kdc.host)===6 ? '['+kdc.host+']' : kdc.host)+':'+kdc.port+'\n').join('')+' }\n',{mode:0o600});
		return { directory, environment: {
			KRB5_CONFIG:config, KRB5_KTNAME:keytabFile, SASL_PATH:plugins,
			KRB5RCACHEDIR:replayDirectory, KRB5RCACHETYPE:'file2', KRB5RCACHENAME:'file2:'+join(replayDirectory,'ldap.rcache')
		} };
	} catch (error) {
		// This directory was created by mkdtemp under the validated private parent.
		if (resolve(directory).startsWith(resolve(runtimeParent)+sep)) await rm(directory,{recursive:true,force:true});
		throw error;
	}
}
