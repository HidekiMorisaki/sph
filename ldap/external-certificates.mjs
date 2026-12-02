import { readProtectedFile } from './protected-file.mjs';

export const externalCertificateMaximum = 128;
export const externalCertificateProfileMaximum = 32768;

export function externalCertificateIdentifier(value) {
    return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value);
}

export function externalCertificateMappings(value) {
    if (!value || value.version !== 1 || Object.keys(value).length !== 2 ||
        !Array.isArray(value.mappings) || value.mappings.length > externalCertificateMaximum) {
        throw Error('Invalid EXTERNAL certificate profile.');
    }
    const subjects = new Set();
    for (const mapping of value.mappings) {
        if (!mapping || Object.keys(mapping).length !== 2 ||
            !externalCertificateIdentifier(mapping.registrationId) || !externalCertificateIdentifier(mapping.directoryKey) ||
            subjects.has(mapping.registrationId)) {
            throw Error('Invalid EXTERNAL certificate mapping.');
        }
        subjects.add(mapping.registrationId);
    }
    return value.mappings;
}

export async function readExternalCertificateMappings(file, owner) {
    if (!file) return [];
    try {
        return externalCertificateMappings(JSON.parse(await readProtectedFile(file, externalCertificateProfileMaximum, owner)));
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
}
