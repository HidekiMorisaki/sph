// SPH adapts the reviewed plugin to its private verifier and TLS bindings.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const path = '/sources/cyrus-sasl-2.1.28/plugins/scram.c';
const original = readFileSync(path);
if (createHash('sha256').update(original).digest('hex') !== 'b3b7216a14ea6997f96b39fb959739b4bb32f5937d63826b422a463a6ff891f7') {
	throw new Error('Unreviewed Cyrus SCRAM source');
}
const source = original.toString('utf8');
const names = ['"*authPassword"', '"authPassword"'];
const counts = [1, 2];
for (const [index, name] of names.entries()) {
	if (source.split(name).length - 1 !== counts[index]) throw new Error('Cyrus verifier property boundary differs');
}
let modified = source.replaceAll('"*authPassword"', '"*sphScramVerifier"').replaceAll('"authPassword"', '"sphScramVerifier"');
const clientBefore = `    Hi (params->utils,
        text->md,
\t(const char *) text->password->data,
\ttext->password->len,
\ttext->salt,
\ttext->salt_len,
\ttext->iteration_count,
\ttext->SaltedPassword);`;
const clientAfter = `    {
        char *prepared = NULL;
        const char *password = (const char *) text->password->data;
        size_t password_len = text->password->len;
        /* RFC 5802 Normalize: use the original when SASLprep fails or is empty. */
        if (stringprep_profile(password, &prepared, "SASLprep", STRINGPREP_NO_UNASSIGNED)
            == STRINGPREP_OK && prepared && prepared[0]) {
            password = prepared;
            password_len = strlen(prepared);
        }
        Hi(params->utils, text->md, password, password_len, text->salt,
            text->salt_len, text->iteration_count, text->SaltedPassword);
        if (prepared) {
            OPENSSL_cleanse(prepared, strlen(prepared));
            free(prepared);
        }
    }`;
if (modified.split(clientBefore).length !== 2 || modified.split('#include <openssl/sha.h>').length !== 2) throw new Error('Cyrus SCRAM normalization boundary differs');
modified = modified.replace(clientBefore, clientAfter).replace('#include <openssl/sha.h>', '#include <stringprep.h>\n#include <openssl/sha.h>');
const bindingBefore = '\tif (strcmp(sparams->cbinding->name, text->cbindingname) != 0) {';
const bindingAfter = `	if (strcmp(sparams->cbinding->name, "sph-multi") == 0) {
	    const unsigned char *next = sparams->cbinding->data;
	    size_t remaining = sparams->cbinding->len;
	    size_t requested = strlen(text->cbindingname);
	    int matched = 0;

	    /* The application supplies length-prefixed name/value pairs. */
	    while (remaining >= 2) {
		size_t name_length = next[0];
		size_t value_length;
		if (name_length > remaining - 2) break;
		value_length = next[1 + name_length];
		if (value_length > remaining - 2 - name_length) break;
		if (requested == name_length && memcmp(next + 1, text->cbindingname, requested) == 0) {
		    matched = value_length == binary_channel_binding_len &&
			CRYPTO_memcmp(next + 2 + name_length,
			    binary_channel_binding + text->gs2_header_length, value_length) == 0;
		    break;
		}
		next += 2 + name_length + value_length;
		remaining -= 2 + name_length + value_length;
	    }
	    if (!matched) {
		sparams->utils->seterror(sparams->utils->conn, 0, "Channel binding does not match this TLS connection");
		result = SASL_BADPROT;
		goto cleanup;
	    }
	    break;
	}

` + bindingBefore;
const reportBefore = 'oparams->cbindingname = text->cbindingname;';
const reportAfter = `/* Report the application property name after checking the selected pair. */
        oparams->cbindingname = sparams->cbinding && strcmp(sparams->cbinding->name, "sph-multi") == 0
            ? sparams->cbinding->name : text->cbindingname;`;
for (const [before, after] of [[bindingBefore, bindingAfter], [reportBefore, reportAfter]]) {
	if (modified.split(before).length !== 2) throw new Error('Cyrus SCRAM TLS binding boundary differs');
	modified = modified.replace(before, after);
}
const nonceBefore = '    client_nonce_len = strlen(nonce);\n    text->nonce = sparams->utils->malloc';
const nonceAfter = [
    '    client_nonce_len = strlen(nonce);',
    '    /* RFC 5802 verified erratum 2651 requires a nonempty nonce. */',
    '    if (client_nonce_len == 0) {',
    '        result = SASL_BADPROT;',
    '        goto cleanup;',
    '    }',
    '    text->nonce = sparams->utils->malloc'
].join('\n');
if (modified.split(nonceBefore).length !== 2) throw new Error('Cyrus SCRAM nonce boundary differs');
modified = modified.replace(nonceBefore, nonceAfter);
writeFileSync(path, '/* SPH modified 2026-11-16 and 2026-11-22. Private verifier, TLS bindings and nonce validation; see /licenses/ldap/README.md. */\n' + modified);

const gssapiPath = '/sources/cyrus-sasl-2.1.28/plugins/gssapi.c';
const originalGssapi = readFileSync(gssapiPath);
if (createHash('sha256').update(originalGssapi).digest('hex') !== '732d311438c588ece922b866aa74d5833734cddedc5a8a1954ef737fa0e6cac0') {
    throw new Error('Unreviewed Cyrus GSSAPI source');
}
const gssapi = originalGssapi.toString('utf8');
const decodeStart = gssapi.indexOf('static int\ngssapi_decode_packet(');
const decodeEnd = gssapi.indexOf('static int gssapi_decode(', decodeStart);
const decode = gssapi.slice(decodeStart, decodeEnd);
const decodeCondition = 'if (GSS_ERROR(maj_stat)) {';
if (decodeStart < 0 || decodeEnd < 0 || decode.split(decodeCondition).length !== 2) {
    throw new Error('Cyrus GSSAPI protected decode boundary differs');
}
writeFileSync(gssapiPath, '/* SPH modified 2026-11-22. RFC 4752 requires successful GSSAPI protected decoding. */\n' +
    gssapi.slice(0, decodeStart) + decode.replace(decodeCondition, 'if (maj_stat != GSS_S_COMPLETE) {') + gssapi.slice(decodeEnd));

const serverPath = '/sources/cyrus-sasl-2.1.28/lib/server.c';
const serverOriginal = readFileSync(serverPath);
const serverExpected = 'dca6000bc4ea3a4008aaf25211dff11026ec42a51b17f65826e000f011dac3f3';
if (createHash('sha256').update(serverOriginal).digest('hex') !== serverExpected) throw new Error('Unreviewed Cyrus password callback source');
const serverSource = serverOriginal.toString('utf8');
const before = `result = checkpass_cb(conn, context, user, pass, passlen,
\t\t\t      s_conn->sparams->propctx);
\tif(result == SASL_OK)
\t    return SASL_OK;`;
const after = `result = checkpass_cb(conn, context, user, pass, passlen,
\t\t\t      s_conn->sparams->propctx);
\t/* SPH's explicit callback is authoritative, including rejection. */
\treturn result;`;
if (serverSource.split(before).length !== 2) throw new Error('Cyrus password callback boundary differs');
writeFileSync(serverPath, '/* SPH modified 2026-11-16. Authoritative explicit password callback. */\n' + serverSource.replace(before, after));
