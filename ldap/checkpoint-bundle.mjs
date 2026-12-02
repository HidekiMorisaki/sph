// The host stops writers and mounts the seven named volumes and two config files.
// This process has no Docker socket and emits only checkpoint metadata.
import {constants} from 'node:fs';
import {lstat, mkdir, mkdtemp, open, rm, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {createOfflineSnapshot, stageOfflineSnapshot, transferCheckpointFile} from './offline-snapshot.mjs';

export const checkpointVolumeRoots = {
    ldapAuthority: '/checkpoint-volumes/ldapAuthority',
    ldapEngine: '/checkpoint-volumes/ldapEngine',
    ldapApi: '/checkpoint-volumes/ldapApi',
    ldapData: '/checkpoint-volumes/ldapData',
    database: '/checkpoint-volumes/database',
    gatewayData: '/checkpoint-volumes/gatewayData',
    gatewayConfig: '/checkpoint-volumes/gatewayConfig'
};

const services = ['api', 'db', 'frontend', 'gateway', 'ldap', 'ldap-initialization', 'migration'];
const format = 'sph-offline-checkpoint';
const maximumManifestSize = 16 * 1024;
const versionPattern = /^\d+\.\d+\.\d+(?:-[.0-9A-Za-z-]+)?(?:\+[.0-9A-Za-z-]+)?$/u;

function invalid() { throw Error('The SPH checkpoint bundle is invalid or unavailable.'); }

function installationMetadata(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        typeof value.productVersion !== 'string' || !versionPattern.test(value.productVersion) ||
        typeof value.sourceCommit !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value.sourceCommit) ||
        typeof value.databaseName !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/u.test(value.databaseName) ||
        !value.images || typeof value.images !== 'object' || Array.isArray(value.images) ||
        Object.keys(value.images).length !== services.length ||
        services.some(service => typeof value.images[service] !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(value.images[service]))) invalid();
    return {productVersion: value.productVersion, sourceCommit: value.sourceCommit, databaseName: value.databaseName,
        images: Object.fromEntries(services.map(service => [service, value.images[service]]))};
}

const descriptor = value => Buffer.from(JSON.stringify({...installationMetadata(value), createdAtUtc: value.createdAtUtc}) + '\n');

async function readBundleManifest(directory) {
    const metadata = await lstat(directory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) invalid();
    const file = await open(join(directory, 'manifest.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let bytes;
    try {
        const before = await file.stat();
        if (!before.isFile() || before.nlink !== 1 || before.size < 1 || before.size > maximumManifestSize) invalid();
        const buffer = Buffer.alloc(maximumManifestSize + 1);
        let length = 0;
        while (length < buffer.length) {
            const read = await file.read(buffer, length, buffer.length - length, length);
            if (!read.bytesRead) break;
            length += read.bytesRead;
        }
        const after = await file.stat();
        if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) invalid();
        bytes = buffer.subarray(0, length);
    } finally { await file.close(); }
    const manifest = JSON.parse(bytes);
    if (manifest?.formatVersion !== 2 || manifest.archiveFormat !== format || manifest.application !== 'SME Portal Hub' ||
        typeof manifest.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(manifest.sha256) ||
        typeof manifest.checkpointId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(manifest.checkpointId) ||
        !Number.isInteger(manifest.files) || manifest.files < 2 || manifest.files > 100000 ||
        typeof manifest.createdAtUtc !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(manifest.createdAtUtc) ||
        !Number.isFinite(Date.parse(manifest.createdAtUtc))) invalid();
    return {...installationMetadata(manifest), formatVersion: 2, archiveFormat: format, application: 'SME Portal Hub',
        createdAtUtc: manifest.createdAtUtc, checkpointId: manifest.checkpointId, sha256: manifest.sha256, files: manifest.files};
}

export async function captureCheckpointBundle(input, directory = '/checkpoint/bundle') {
    const metadata = {...installationMetadata(input), createdAtUtc: new Date().toISOString()};
    const applicationConfiguration = await mkdtemp('/tmp/sph-checkpoint-');
    const roots = {...checkpointVolumeRoots, applicationConfiguration};
    try {
        await transferCheckpointFile('/checkpoint-configuration/environment', join(applicationConfiguration, 'environment'));
        await transferCheckpointFile('/checkpoint-configuration/Caddyfile', join(applicationConfiguration, 'Caddyfile'));
        await writeFile(join(applicationConfiguration, 'checkpoint.json'), descriptor(metadata), {mode: 0o600, flag: 'wx'});
        await mkdir(directory, {mode: 0o700});
        const snapshot = await createOfflineSnapshot({roots, destination: join(directory, 'snapshot')});
        const manifest = {formatVersion: 2, application: 'SME Portal Hub', archiveFormat: format, ...metadata, ...snapshot};
        // A partial capture lacks the manifest and cannot be staged.
        const file = await open(join(directory, 'manifest.json'), 'wx', 0o600);
        try { await file.writeFile(JSON.stringify(manifest, null, 2) + '\n'); await file.sync(); }
        finally { await file.close(); }
        const root = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY);
        try { await root.sync(); }
        finally { await root.close(); }
        return manifest;
    } finally { await rm(applicationConfiguration, {recursive: true, force: true}); }
}

export async function stageCheckpointBundle(source = '/host-checkpoint', destination = '/checkpoint/snapshot') {
    const manifest = await readBundleManifest(source);
    const roots = {...checkpointVolumeRoots, applicationConfiguration: '/checkpoint-volumes/applicationConfiguration'};
    const expectedDescriptor = createHash('sha256').update(descriptor(manifest)).digest('hex');
    await stageOfflineSnapshot({roots, source: join(source, 'snapshot'), destination, expectedManifestHash: manifest.sha256}, snapshot => {
        const files = snapshot.entries.filter(entry => entry.type === 'file');
        const stored = files.find(entry => entry.root === 'applicationConfiguration' && entry.path === 'checkpoint.json');
        if (snapshot.checkpointId !== manifest.checkpointId || files.length !== manifest.files || stored?.sha256 !== expectedDescriptor) invalid();
    });
    return manifest;
}
