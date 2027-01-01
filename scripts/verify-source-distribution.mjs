// Release gate for the source-only Git distribution; not an image-license audit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root));
const json = async path => JSON.parse(await read(path));
const hash = value => createHash('sha256').update(value).digest('hex');
const files = execFileSync('git', ['ls-files', '-z'], { cwd: fileURLToPath(root), encoding: 'utf8' }).split('\0').filter(Boolean);
assert.ok(files.length);
for (const file of files) {
 assert.ok(!/(?:^|\/)(?:node_modules|build|\.svelte-kit|\.runtime|TEMP)(?:\/|$)/.test(file), 'Excluded distribution content: ' + file);
 assert.ok(!/(?:^|\/)\.env$|\.(?:dump|pem|key)$/.test(file), 'Private distribution content: ' + file);
}
await import('../frontend/scripts/verify-distribution.mjs');
const scannerVersion = '1.13.0';
const scannerPath = `/vendor/quagga2-${scannerVersion}/`;
const scannerDir = 'frontend/static' + scannerPath;
assert.deepEqual(files.filter(file => file.startsWith('frontend/static/vendor/quagga2-')).sort(),
 ['LICENSES.txt', 'quagga.min.js', 'source.json'].map(file => scannerDir + file));
const scanner = await json(scannerDir + 'source.json');
assert.equal(scanner.version, scannerVersion);
assert.equal(scanner.file, 'dist/quagga.min.js');
assert.equal(hash(await read(scannerDir + 'quagga.min.js')), scanner.sha256);
const scannerNotices = await read(scannerDir + 'LICENSES.txt');
assert.equal(hash(scannerNotices), scanner.noticesSha256);
for (const name of [`Quagga2 ${scannerVersion}`, 'gl-matrix 3.4.4', 'Lodash 4.18.1', 'Underscore', '@babel/runtime 7.28.4', 'regenerator-runtime', 'Facebook, Inc.', 'webpack 4.47.0']) {
 assert.ok(scannerNotices.includes(name), 'Scanner notice: ' + name);
}
assert.ok((await read('frontend/src/lib/isbn-scanner.ts')).includes(scannerPath + 'quagga.min.js'));
const font = await json('frontend/static/fonts/source.json');
assert.equal(hash(await read('frontend/static/fonts/' + font.distributedFile)), font.sha256);
assert.equal((await read('frontend/static/fonts/COPYRIGHT.txt')).toString().trim(), font.copyright);
assert.ok((await read('frontend/static/fonts/OFL.txt')).toString().includes('SIL OPEN FONT LICENSE Version 1.1'));
assert.ok((await read('frontend/static/licenses/gentelella-MIT.txt')).toString().includes('Copyright'));
const native = await json('licenses/build-native/manifest.json');
for (const entry of native.retainedArtifacts) assert.equal(hash(await read('licenses/build-native/' + entry.file)), entry.sha256, 'Native original notice changed: ' + entry.file);
const ldapNotices = await json('licenses/ldap/manifest.json');
for (const [file, expected] of Object.entries(ldapNotices.noticeFiles)) {
 const path = 'licenses/ldap/' + file;
 assert.ok(files.includes(path), 'LDAP original notice is not tracked: ' + path);
 assert.equal(hash(await read(path)), expected, 'LDAP original notice changed: ' + file);
}
const supplemental = await json('licenses/npm-supplemental-manifest.json');
for (const path of ['api/licenses/npm-SUPPLEMENTAL-NOTICES.txt', 'frontend/static/licenses/npm-SUPPLEMENTAL-NOTICES.txt']) assert.equal(hash(await read(path)), supplemental.noticeSha256);
for (const project of ['api', 'frontend']) {
 const manifest = await json(project + '/licenses/distribution-manifest.json');
 const lock = await json(project + '/package-lock.json');
 for (const packageName of ['node_modules/is-module', 'node_modules/pg-types', 'node_modules/pgpass']) {
  if (project === 'frontend' && packageName !== 'node_modules/is-module') continue;
  if (lock.packages[packageName]) assert.ok(manifest.entries.some(entry => entry.package === packageName && /readme/i.test(entry.file)), 'README grant omitted: ' + packageName);
  else assert.ok(!manifest.entries.some(entry => entry.package === packageName), 'Stale excluded-package notice: ' + packageName);
 }
 assert.ok(manifest.entries.some(entry => entry.package === 'node_modules/typescript' && entry.file === 'ThirdPartyNoticeText.txt'), 'TypeScript notice omitted');
}
console.log('Source-only distribution verified: installed dependencies/builds excluded; original PDF/scanner/font grants and supplemental notices retained. Built images are outside this release scope.');
