// Single-host LDAP process ownership, protected transports and persistent MDB.
import { spawn } from 'node:child_process';
import { readFile, writeFile, rename, mkdir, stat, unlink, open } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createTcpServer, createConnection, isIP } from 'node:net';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import tls from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';
import { startAuthorizationBridge } from './authorization-bridge.mjs';
import { startPasswordBridge } from './password-bridge.mjs';
import { createCredentialStore, executeNativeLdap, internalLdapConfiguration } from './credential-store.mjs';
import { createCredentialService } from './credential-service.mjs';
import { createDirectoryStore, normalizeDirectoryDns } from './directory-store.mjs';
import { prepareKerberos } from './kerberos.mjs';
import { readKerberosProfile } from './kerberos-profile.mjs';
import { externalCertificateMappings, readExternalCertificateMappings } from './external-certificates.mjs';
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const REALM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;
function invalid() { throw new Error('LDAP runtime configuration is invalid.'); }
function path(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || /[\0\r\n"\\]/.test(value)) {
        invalid();
    }
    return value;
}
function quote(value) {
    return '"' + path(value) + '"';
}
function integer(value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) {
        invalid();
    }
    return value;
}

export function validateManagedLimits(limits) {
    if (!limits || typeof limits !== 'object' || Array.isArray(limits) || Object.keys(limits).length !== 4) invalid();
    return {
        searchSize: integer(limits.searchSize, 1, 1000000),
        searchSeconds: integer(limits.searchSeconds, 1, 300),
        connections: integer(limits.connections, 1, 10000),
        pageSize: integer(limits.pageSize, 1, 500)
    };
}
async function privateDirectory(directory) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const metadata = await stat(directory);
    if (!metadata.isDirectory() || metadata.uid !== process.getuid() || (metadata.mode & 0o077) !== 0)
        throw new Error('LDAP runtime directories require private service ownership.');
}
async function privateFile(file, maximum = 65536) {
    path(file);
    const metadata = await stat(file);
    if (!metadata.isFile() || metadata.uid !== process.getuid() || (metadata.mode & 0o077) !== 0 || metadata.size < 1 || metadata.size > maximum)
        throw new Error('LDAP runtime files require private service ownership.');
    return readFile(file);
}
async function atomicJson(file, value) {
    const temporary = file + '.new';
    const handle = await open(temporary, 'w', 0o600);
    try {
        await handle.writeFile(JSON.stringify(value) + '\n');
        await handle.sync();
    }
    finally {
        await handle.close();
    }
    await rename(temporary, file);
    const directory = await open(dirname(file), 'r');
    try {
        await directory.sync();
    }
    finally {
        await directory.close();
    }
}
function ldif(name, values) { return values.map(value => name + ':: ' + Buffer.from(value).toString('base64') + '\n').join(''); }
function baseAttributes(input) {
    const value = input ?? { objectClass: ['domain'], dc: ['sph'] };
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 32)
        invalid();
    for (const [name, values] of Object.entries(value)) {
        if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name) || name.toLowerCase() === 'dn' || !Array.isArray(values) || !values.length || values.length > 16
            || values.some(item => typeof item !== 'string' || !item.length || Buffer.byteLength(item) > 4096 || item.includes('\0')))
            invalid();
    }
    if (!Object.keys(value).some(name => name.toLowerCase() === 'objectclass'))
        invalid();
    return value;
}
export function validateRuntimeConfiguration(value) {
    const keys = ['baseDn', 'baseEntry', 'hostname', 'realm', 'dataDirectory', 'runtimeDirectory', 'tls', 'authorization', 'password', 'credentialService', 'limits', 'kerberos', 'externalIdentities', 'clientCertificateMappings'];
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key)))
        invalid();
    const baseDn = value.baseDn ?? 'dc=sph,dc=local', hostname = value.hostname ?? 'localhost', realm = value.realm ?? 'sph.local';
    if (typeof baseDn !== 'string' || !baseDn || Buffer.byteLength(baseDn) > 1024 || /[\0\r\n]/u.test(baseDn) || !HOST.test(hostname) || !REALM.test(realm))
        invalid();
    if (baseDn !== 'dc=sph,dc=local' && !value.baseEntry)
        invalid();
    const dataDirectory = path(value.dataDirectory), runtimeDirectory = path(value.runtimeDirectory);
    if (resolve(dataDirectory) === resolve(runtimeDirectory))
        invalid();
    const tls = value.tls, authorization = value.authorization, credentialService = value.credentialService;
    if (!tls || !authorization || !credentialService)
        invalid();
    for (const file of [tls.caFile, tls.certificateFile, tls.keyFile, tls.provisionerCertificateFile, tls.provisionerKeyFile, authorization.keyFile])
        path(file);
    if (typeof tls.provisionerSubject !== 'string' || !/^cn=[A-Za-z0-9 ._-]{1,128}$/i.test(tls.provisionerSubject))
        invalid();
    integer(credentialService.port ?? 9443, 1, 65535);
    if (!isIP(credentialService.host ?? '0.0.0.0'))
        invalid();
    if (value.kerberos && (value.kerberos.realm !== realm || value.kerberos.hostname !== hostname))
        invalid();
    const externalIdentities=value.externalIdentities??[];
    if(!Array.isArray(externalIdentities)||externalIdentities.length>128)invalid();
    for(const mapping of externalIdentities){
        if(!mapping||typeof mapping!=='object'||Object.keys(mapping).some(key=>!['subject','username'].includes(key))
            ||typeof mapping.subject!=='string'||!mapping.subject||Buffer.byteLength(mapping.subject)>4096||/[\0\r\n]/.test(mapping.subject)
            ||typeof mapping.username!=='string'||!mapping.username||Buffer.byteLength(mapping.username)>256||/[\0\r\n]/.test(mapping.username))invalid();
    }
    const clientCertificateMappings = externalCertificateMappings({version: 1, mappings: value.clientCertificateMappings ?? []});
    const limits = { searchSize: 500, searchSeconds: 10, connections: 100, pageSize: 100, ...value.limits };
    if (Object.keys(limits).some(key => !['searchSize', 'searchSeconds', 'connections', 'pageSize'].includes(key)))
        invalid();
    integer(limits.searchSize, 1, 1000000);
    integer(limits.searchSeconds, 1, 3600);
    integer(limits.connections, 1, 100000);
    integer(limits.pageSize, 1, 1000000);
    return { ...value, baseDn, hostname, realm, dataDirectory, runtimeDirectory, tls, authorization, credentialService, limits, baseEntry: baseAttributes(value.baseEntry), externalIdentities, clientCertificateMappings };
}
export function renderSlapdConfiguration(configuration, baseDn) {
    const { tls, hostname, realm, dataDirectory, runtimeDirectory, limits } = configuration;
    const literal = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const root = 'cn=provisioner,' + baseDn;
    const dnText = value => value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    const quotedBase = dnText(baseDn), quotedRoot = dnText(root);
    // An empty projected group stores its required member as the naming context.
    const emptyMembership = dnText(Buffer.from(baseDn).reduce((text, byte) => text + '\\' + byte.toString(16).padStart(2, '0'), ''));
    const escapedUid=value=>Buffer.from(value).reduce((text,byte)=>text+(/[A-Za-z0-9._-]/.test(String.fromCharCode(byte))?String.fromCharCode(byte):'\\'+byte.toString(16).padStart(2,'0')),'');
    const external=configuration.externalIdentities.map(mapping=>'authz-regexp "^'+dnText(literal(mapping.subject))+'$" "'+dnText('uid='+escapedUid(mapping.username)+',ou=people,'+baseDn)+'"\n').join('');
    // OpenLDAP's rewrite engine uses %% to emit a literal percent in the LDAP URI.
    const people = encodeURIComponent('ou=people,' + baseDn).replaceAll('%', '%%');
    const mappedClients = configuration.clientCertificateMappings.map(({registrationId, directoryKey}) => {
        return 'authz-regexp "^cn=sph-ldap-client-' + registrationId + '$" "ldap:///' +
            people + '??one?(sphDirectoryKey=' + directoryKey + ')"\n';
    }).join('');
    const gssapi = configuration.kerberos ? `authz-regexp "^uid=([^,@]+),cn=${literal(realm.toLowerCase())},cn=gssapi,cn=auth$" "uid=$1,ou=people,${quotedBase}"\n` : '';
    return `include /etc/openldap/schema/core.schema
include /etc/openldap/schema/cosine.schema
include /etc/openldap/schema/inetorgperson.schema
include /etc/openldap/schema/nis.schema
include /etc/openldap/schema/sph.schema
modulepath /usr/local/libexec/openldap
moduleload argon2
moduleload sph-gate
pidfile ${quote(join(runtimeDirectory, 'slapd.pid'))}
argsfile ${quote(join(runtimeDirectory, 'slapd.args'))}
TLSCACertificateFile ${quote(tls.caFile)}
TLSCertificateFile ${quote(tls.certificateFile)}
TLSCertificateKeyFile ${quote(tls.keyFile)}
TLSProtocolMin 3.3
TLSCipherSuite ECDHE+AESGCM:ECDHE+CHACHA20
TLSVerifyClient try
sasl-host ${hostname}
sasl-realm ${realm}
sasl-cbinding tls-endpoint
sasl-secprops noanonymous,minssf=128
security simple_bind=128
disallow proxy_authz_non_critical
sockbuf_max_incoming 1048576
sockbuf_max_incoming_auth 1048576
conn_max_pending 16
conn_max_pending_auth 64
sizelimit ${limits.searchSize}
timelimit ${limits.searchSeconds}
authz-regexp "^uid=([^,]+),cn=${literal(realm)},cn=scram-sha-(256|512)(-plus)?,cn=auth$" "uid=$1,ou=people,${quotedBase}"
authz-regexp "^uid=([^,]+),cn=${literal(realm)},cn=plain,cn=auth$" "uid=$1,ou=people,${quotedBase}"
authz-regexp "^${literal(tls.provisionerSubject)}$" "${quotedRoot}"
${mappedClients}${external}${gssapi}access to dn.base="" by * read
access to filter="(sphDirectoryState=deleted)" by * none
access to filter="(&(objectClass=groupOfNames)(member=${emptyMembership}))" attrs=member by * none
access to dn.base="${quotedBase}" attrs=memberOf by * none
access to attrs=userPassword,sphScramVerifier,sphDirectoryKey,sphCredentialVersion,sphCredentialOperation,sphPasswordHistory,sphProjectionVersion,sphDirectoryState by anonymous auth by * none
access to * by users read by anonymous auth by * none
database frontend
overlay sph-gate
database mdb
suffix "${quotedBase}"
rootdn "${quotedRoot}"
directory ${quote(join(dataDirectory, 'mdb'))}
maxsize 1073741824
limits users size.soft=${limits.searchSize} size.hard=${limits.searchSize} time.soft=${limits.searchSeconds} time.hard=${limits.searchSeconds} size.pr=${limits.pageSize} size.prtotal=unlimited
overlay memberof
memberof-refint TRUE
overlay sssvlv
overlay syncprov
`;
}
async function waitForEngine(caFile, child) {
    const ca = await readFile(caFile);
    for (let attempt = 0; attempt < 60; attempt++) {
        if (child.exitCode !== null || child.signalCode !== null)
            throw new Error('LDAP engine exited before readiness.');
        const ready = await new Promise(resolveResult => {
            const socket = tls.connect({ host: '127.0.0.1', port: 2636, servername: 'localhost', ca, rejectUnauthorized: true, minVersion: 'TLSv1.3' });
            const finish = value => { socket.destroy(); resolveResult(value); };
            socket.setTimeout(500, () => finish(false));
            socket.once('secureConnect', () => finish(true));
            socket.once('error', () => finish(false));
        });
        if (ready)
            return;
        await delay(100);
    }
    throw new Error('LDAP engine readiness timed out.');
}
// Public TCP listeners forward bytes without terminating TLS. The shared cap
// covers LDAP and LDAPS, while the loopback credential listener stays available.
async function publicListeners(maximum) {
    const sockets = new Set(), servers = [];
    let active = 0;
    try {
        for (const [port, target] of [[1389, 1388], [1636, 1635]]) {
            const server = createTcpServer(client => {
                if (active >= maximum) {
                    client.destroy();
                    return;
                }
                active++;
                const upstream = createConnection({ host: '127.0.0.1', port: target });
                sockets.add(client);
                sockets.add(upstream);
                const timer = setTimeout(() => upstream.destroy(), 3000);
                const close = () => { client.destroy(); upstream.destroy(); };
                client.once('close', () => { active--; sockets.delete(client); close(); });
                upstream.once('close', () => { clearTimeout(timer); sockets.delete(upstream); close(); });
                client.on('error', close);
                upstream.on('error', close);
                upstream.once('connect', () => { clearTimeout(timer); client.pipe(upstream); upstream.pipe(client); });
            });
            servers.push(server);
            await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(port, '0.0.0.0', resolveListen); });
        }
        return { async close() { for (const socket of sockets)
                socket.destroy(); await Promise.all(servers.map(server => new Promise(resolveClose => server.close(resolveClose)))); } };
    }
    catch (error) {
        for (const socket of sockets)
            socket.destroy();
        for (const server of servers)
            server.close();
        throw error;
    }
}
async function createRuntime(input, progress) {
    const configuration = validateRuntimeConfiguration(input);
    const { dataDirectory, runtimeDirectory, tls: material } = configuration;
    progress.stage = 'filesystem';
    await privateDirectory(dataDirectory);
    await privateDirectory(runtimeDirectory);
    await privateDirectory(join(dataDirectory, 'mdb'));
    progress.stage = 'layout';
    const [baseDn] = await normalizeDirectoryDns([configuration.baseDn]);
    if(configuration.externalIdentities.length){
        const subjects=await normalizeDirectoryDns([configuration.tls.provisionerSubject,...configuration.externalIdentities.map(mapping=>mapping.subject)]);
        if(new Set(subjects).size!==subjects.length)invalid();
        configuration.externalIdentities=configuration.externalIdentities.map((mapping,index)=>({...mapping,subject:subjects[index+1]}));
    }
    const layoutFile = join(dataDirectory, 'layout.json');
    let layout;
    try {
        layout = JSON.parse(await privateFile(layoutFile, 4096));
    }
    catch (error) {
        if (error.code !== 'ENOENT')
            throw error;
    }
    if (layout && (layout.version !== 1 || layout.baseDn !== baseDn))
        throw new Error('LDAP persistent directory configuration differs.');
    if (!layout)
        await atomicJson(layoutFile, { version: 1, baseDn });
    progress.stage = 'tls';
    for (const file of [material.provisionerKeyFile, configuration.authorization.keyFile]) {
        const bytes = await privateFile(file, file === configuration.authorization.keyFile ? 4096 : 65536);
        bytes.fill(0);
    }
    const privateKey = await privateFile(material.keyFile);
    const certificateMetadata = await stat(material.certificateFile);
    if (!certificateMetadata.isFile() || certificateMetadata.size < 1 || certificateMetadata.size > 65536) {
        privateKey.fill(0);
        throw new Error('LDAP server certificate is unavailable.');
    }
    let certificate;
    try {
        certificate = new X509Certificate(await readFile(material.certificateFile));
        if (!certificate.checkPrivateKey(createPrivateKey(privateKey)))
            throw new Error('LDAP server key differs from its certificate.');
    }
    finally {
        privateKey.fill(0);
    }
    const certificateNotAfter = certificate.validToDate.toISOString();
    if (certificate.validFromDate > Date.now() || certificate.validToDate <= Date.now())
        throw new Error('LDAP server certificate is outside its validity period.');
    const file = join(runtimeDirectory, 'slapd.conf');
    await writeFile(file, renderSlapdConfiguration(configuration, baseDn), { mode: 0o600 });
    progress.stage = 'native_configuration';
    const check = await executeNativeLdap('/usr/local/sbin/slaptest', ['-u', '-f', file], '', process.env);
    if (check.status !== 0)
        throw new Error('LDAP engine configuration validation failed.');
    const services = [];
    let child, publicProxy, stopping = false, closedResolve;
    const closed = new Promise(resolveClosed => { closedResolve = resolveClosed; });
    const readyFile = join(runtimeDirectory, 'ready.json');
    await unlink(readyFile).catch(error => { if (error.code !== 'ENOENT')
        throw error; });
    let stoppingPromise;
    function stop() {
        if (stoppingPromise)
            return stoppingPromise;
        stopping = true;
        stoppingPromise = (async () => {
            await unlink(readyFile).catch(() => { });
            await publicProxy?.close();
            if (child && child.exitCode === null && child.signalCode === null) {
                const done = new Promise(resolveExit => child.once('exit', resolveExit));
                child.kill('SIGTERM');
                const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
                await done;
                clearTimeout(timer);
            }
            for (const server of services.reverse()) {
                server.closeAllConnections?.();
                await new Promise(resolveClose => server.close(resolveClose));
            }
            closedResolve();
        })();
        return stoppingPromise;
    }
    try {
        progress.stage = 'authorization';
        const authorization = await startAuthorizationBridge({ socketPath: join(runtimeDirectory, 'authorization.sock'), apiOrigin: configuration.authorization.apiOrigin, keyFile: configuration.authorization.keyFile });
        services.push(authorization);
        if (configuration.password) {
            const bridge = await startPasswordBridge({ ...configuration.password, socketPath: join(runtimeDirectory, 'password.sock') });
            services.push(bridge);
        }
        let environment = { ...process.env, SPH_LDAP_GATE_SOCKET: join(runtimeDirectory, 'authorization.sock'), SPH_LDAP_CREDENTIAL_LISTENER: 'ldaps://127.0.0.1:2636' };
        // Optional mechanisms use only the validated runtime configuration.
        // Parent process settings must not enable an unconfigured Kerberos realm.
        for (const key of ['SASL_PATH','SASL_CONF_PATH','KRB5_CONFIG','KRB5_KTNAME','KRB5CCNAME','KRB5RCACHEDIR','KRB5RCACHETYPE','KRB5RCACHENAME'])
            delete environment[key];
        if (configuration.password)
            environment.SPH_LDAP_PASSWORD_SOCKET = join(runtimeDirectory, 'password.sock');
        else
            delete environment.SPH_LDAP_PASSWORD_SOCKET;
        if (configuration.kerberos) {
            await privateDirectory(configuration.kerberos.replayDirectory);
            const kerberos = await prepareKerberos(configuration.kerberos, runtimeDirectory);
            environment = { ...environment, ...kerberos.environment };
        }
        progress.stage = 'engine';
        child = spawn('/usr/local/libexec/slapd', ['-f', file, '-h', 'ldap://127.0.0.1:1388 ldaps://127.0.0.1:1635 ldaps://127.0.0.1:2636', '-d', '0'], { env: environment, stdio: 'ignore' });
        child.on('error', () => { if (!stopping)
            void stop(); });
        child.on('exit', () => { if (!stopping) {
            process.exitCode = 1;
            void stop();
        } });
        await waitForEngine(material.caFile, child);
        progress.stage = 'bootstrap';
        const internal = { uri: 'ldaps://127.0.0.1:2636', baseDn, caFile: material.caFile, certificateFile: material.provisionerCertificateFile, keyFile: material.provisionerKeyFile };
        const { environment: clientEnvironment, common } = await internalLdapConfiguration(internal);
        const entries = [{ dn: baseDn, attributes: configuration.baseEntry }, ...['people', 'groups', 'services', 'posix-groups'].map(name => ({ dn: 'ou=' + name + ',' + baseDn, attributes: { objectClass: ['organizationalUnit'], ou: [name] } }))];
        for (const entry of entries) {
            const existing = await executeNativeLdap('/usr/local/bin/ldapsearch', [...common, '-LLL', '-b', entry.dn, '-s', 'base', '(objectClass=*)', '1.1'], '', clientEnvironment);
            if (existing.status === 0)
                continue;
            if (existing.status !== 32) {
                progress.ldapCode = existing.status;
                throw new Error('LDAP directory initialization is unavailable.');
            }
            const content = ldif('dn', [entry.dn]) + Object.entries(entry.attributes).map(([name, values]) => ldif(name, values)).join('') + '\n';
            const added = await executeNativeLdap('/usr/local/bin/ldapadd', common, content, clientEnvironment);
            if (added.status !== 0 && added.status !== 68) {
                progress.ldapCode = added.status;
                throw new Error('LDAP directory initialization failed.');
            }
        }
        progress.stage = 'credential_service';
        const store = await createCredentialStore(internal), directory = await createDirectoryStore(internal);
        const externalKerberos = configuration.kerberos
            ? { realm: configuration.kerberos.realm, servicePrincipal: configuration.kerberos.servicePrincipal } : null;
        const credentialService = await createCredentialService(configuration.credentialService, store, directory,()=>({ready:!stopping&&child.exitCode===null&&child.signalCode===null,baseDn,certificateNotAfter,configurationVersion:1,searchSizeLimit:configuration.limits.searchSize,searchTimeLimitSeconds:configuration.limits.searchSeconds,connectionLimit:configuration.limits.connections,pageSizeLimit:configuration.limits.pageSize,externalKerberos}));
        services.push(credentialService);
        await new Promise((resolveListen, reject) => { credentialService.once('error', reject); credentialService.listen(configuration.credentialService.port ?? 9443, configuration.credentialService.host ?? '0.0.0.0', resolveListen); });
        progress.stage = 'listeners';
        publicProxy = await publicListeners(configuration.limits.connections);
        if (stopping)
            throw new Error('LDAP runtime stopped before readiness.');
        await atomicJson(readyFile, { pid: process.pid, enginePid: child.pid, baseDn, certificateNotAfter, readyAt: new Date().toISOString() });
        return { stop, closed, store, directory, certificateNotAfter };
    }
    catch {
        await stop();
        throw new Error('LDAP runtime could not start.');
    }
}
export async function startLdapRuntime(input) {
    const progress = { stage: 'configuration' };
    try {
        return await createRuntime(input, progress);
    }
    catch {
        const error = new Error('LDAP runtime could not start.');
        error.code = progress.stage;
        error.ldapCode = progress.ldapCode;
        throw error;
    }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const bytes = await privateFile(process.env.SPH_LDAP_CONFIGURATION_FILE ?? '/run/sph-ldap-config/runtime.json');
        const configuration = await readKerberosProfile(JSON.parse(bytes), process.env.SPH_LDAP_KERBEROS_PROFILE_FILE);
        if (process.env.SPH_LDAP_EXTERNAL_CERTIFICATES_FILE) {
            configuration.clientCertificateMappings = await readExternalCertificateMappings(
                process.env.SPH_LDAP_EXTERNAL_CERTIFICATES_FILE, process.getuid());
        }
        const limitsFile = process.env.SPH_LDAP_LIMITS_FILE;
        if (limitsFile) {
            const limits = await privateFile(limitsFile, 1024).catch(error => {
                if (error.code !== 'ENOENT') throw error;
            });
            if (limits) configuration.limits = validateManagedLimits(JSON.parse(limits));
        }
        const runtime = await startLdapRuntime(configuration);
        process.once('SIGTERM', () => void runtime.stop());
        process.once('SIGINT', () => void runtime.stop());
        await runtime.closed;
    }
    catch (error) {
        const code = ['configuration', 'filesystem', 'layout', 'tls', 'native_configuration', 'authorization', 'engine', 'bootstrap', 'credential_service', 'listeners'].includes(error.code) ? error.code : 'configuration';
        console.error('LDAP runtime startup failed. ' + code + (Number.isInteger(error.ldapCode) ? ' LDAP result ' + error.ldapCode : ''));
        process.exitCode = 1;
    }
}
