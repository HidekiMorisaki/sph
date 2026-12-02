import {lstat,readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';

const KEYS=[
    'SPH_LDAP_BASE_DN','SPH_LDAP_CREDENTIAL_ORIGIN','SPH_LDAP_CREDENTIAL_CA_FILE','SPH_LDAP_CREDENTIAL_CERTIFICATE_FILE','SPH_LDAP_CREDENTIAL_KEY_FILE',
    'SPH_LDAP_MACHINE_KEY_FILE','SPH_LDAP_PASSWORD_PORT','SPH_LDAP_PASSWORD_BIND_HOST','SPH_LDAP_PASSWORD_CA_FILE',
    'SPH_LDAP_PASSWORD_CERTIFICATE_FILE','SPH_LDAP_PASSWORD_KEY_FILE','SPH_LDAP_PASSWORD_CLIENT_FINGERPRINTS_FILE'
];

// Operators can still supply explicit environment values. The private generated
// file supplies installation defaults before any authentication services load.
export async function loadLdapApiEnvironment(environment=process.env){
    const file=environment.SPH_LDAP_API_CONFIGURATION_FILE;
    if(!file)return null;
    try {
        if(!isAbsolute(file) || /[\0\r\n]/u.test(file))throw new Error();
        const metadata=await lstat(file);
        if(!metadata.isFile() || metadata.isSymbolicLink() || metadata.size<1 || metadata.size>65536
            || process.platform!=='win32' && (metadata.uid!==process.getuid() || (metadata.mode&0o077)!==0))throw new Error();
        const value=JSON.parse(await readFile(file,'utf8'));
        if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(key=>!['version','generationKey','environment'].includes(key))
            || value.version!==1 || typeof value.generationKey!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value.generationKey)
            || !value.environment || typeof value.environment!=='object' || Array.isArray(value.environment)
            || Object.keys(value.environment).length!==KEYS.length || Object.keys(value.environment).some(key=>!KEYS.includes(key)))throw new Error();
        for(const key of KEYS){
            if(typeof value.environment[key]!=='string' || !value.environment[key].length || value.environment[key].length>4096 || /[\0\r\n]/u.test(value.environment[key]))throw new Error();
        }
        for(const key of KEYS)if(environment[key]===undefined)environment[key]=value.environment[key];
        return {generationKey:value.generationKey};
    } catch {throw new Error('The private LDAP API configuration is unavailable.');}
}
