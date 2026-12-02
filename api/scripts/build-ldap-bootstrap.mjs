// Build the migration job's common-authentication entry point from the same
// server services used by the API. Runtime provisioning starts Node directly.
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
await build({
    absWorkingDir:fileURLToPath(new URL('../',import.meta.url)),
    entryPoints:['src/lib/server/ldap/bootstrap.ts'],
    outfile:'scripts/generated/ldap-bootstrap.mjs',
    bundle:true,platform:'node',format:'esm',target:'node22',packages:'external',
    alias:{'#lib':fileURLToPath(new URL('../src/lib/',import.meta.url))},
    logLevel:'error'
});
