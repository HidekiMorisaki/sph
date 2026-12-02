import {loadLdapApiEnvironment} from '../../ldap/api-environment.mjs';

await loadLdapApiEnvironment();
await import('../build/index.js');
