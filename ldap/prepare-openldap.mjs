import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const path = '/sources/openldap-2.6.16/servers/slapd/sasl.c';
const original = readFileSync(path);
const expected = '076df39a3fc24667862e0931dea5f579cb439859bf4e94cdc6666f7c6d6f06bb';
if (createHash('sha256').update(original).digest('hex') !== expected) throw new Error('Unreviewed OpenLDAP SASL source');
let source = original.toString('utf8');
const edits = [
	['#include <rewrite.h>', '#include <rewrite.h>\n#include <openssl/ssl.h>\n#include "sph-gate-link.c"'],
	['int slap_sasl_cbinding( Connection *conn, void *ssl )', `#ifdef SASL_CHANNEL_BINDING
/* One-byte name and value lengths, followed by their raw bytes. */
static unsigned char *sph_pack_binding(unsigned char *out, const char *name,
	const unsigned char *value, size_t length)
{
	size_t name_length = strlen(name);
	*out++ = (unsigned char)name_length;
	memcpy(out, name, name_length);
	out += name_length;
	*out++ = (unsigned char)length;
	memcpy(out, value, length);
	return out + length;
}

static sasl_channel_binding_t *sph_server_bindings(SSL *ssl, int type)
{
	static const char label[] = "EXPORTER-Channel-Binding";
	sasl_channel_binding_t *endpoint = ldap_pvt_sasl_cbinding(ssl, type, 1);
	sasl_channel_binding_t *combined, *unique = NULL;
	unsigned char exported[32], *output;
	const unsigned char *data = exported;
	const char *name;
	size_t size, bytes;

	if ( !endpoint || type != LDAP_OPT_X_SASL_CBINDING_TLS_ENDPOINT )
		return endpoint;
	if ( SSL_version(ssl) == TLS1_3_VERSION ) {
		if ( !SSL_export_keying_material(ssl, exported, sizeof(exported),
			label, sizeof(label) - 1, NULL, 0, 0) ) return endpoint;
		name = "tls-exporter";
		size = sizeof(exported);
	} else if ( SSL_version(ssl) == TLS1_2_VERSION ) {
		/* RFC 7677 requires EMS when using SCRAM-PLUS on resumed TLS 1.2. */
		if ( SSL_session_reused(ssl) && SSL_get_extms_support(ssl) != 1 ) {
			free(endpoint);
			return NULL;
		}
		unique = ldap_pvt_sasl_cbinding(ssl, LDAP_OPT_X_SASL_CBINDING_TLS_UNIQUE, 1);
		if ( !unique ) return endpoint;
		name = unique->name;
		size = unique->len;
		data = unique->data;
	} else {
		return endpoint;
	}

	bytes = 4 + strlen(endpoint->name) + endpoint->len + strlen(name) + size;
	combined = malloc(sizeof(*combined) + bytes);
	if ( combined ) {
		output = (unsigned char *)(combined + 1);
		combined->name = "sph-multi";
		combined->len = bytes;
		combined->data = output;
		combined->critical = endpoint->critical;
		output = sph_pack_binding(output, endpoint->name, endpoint->data, endpoint->len);
		sph_pack_binding(output, name, data, size);
		free(endpoint);
	}
	free(unique);
	return combined ? combined : endpoint;
}
#endif

int slap_sasl_cbinding( Connection *conn, void *ssl )`],
	['cb = ldap_pvt_sasl_cbinding( ssl, i, 1 );', 'cb = sph_server_bindings( ssl, i );'],
	['\tif ( strcmp( option, "auxprop_plugin" )) {', '\tif (strcmp(option, "mech_list") == 0) {\n\t\t*result = "EXTERNAL PLAIN SCRAM-SHA-256 SCRAM-SHA-512 GSSAPI";\n\t\tif (len) *len = strlen(*result);\n\t\treturn SASL_OK;\n\t}\n\tif ( strcmp( option, "auxprop_plugin" )) {'],
	['if (rs->sr_type != REP_SEARCH) return rs->sr_err;', 'if (rs->sr_type != REP_SEARCH) return rs->sr_err;\n\t/* Capture the generation from the same MDB entry as the SCRAM verifier. */\n\tif (!(sl->flags & SASL_AUXPROP_AUTHZID) &&\n\t\tsph_ldap_capture_credentials(op, rs->sr_entry) != LDAP_SUCCESS) return LDAP_INVALID_CREDENTIALS;'],
	['ok:\n\tif (conn->c_sasl_bindop) {', 'ok:\n\tif (sph_ldap_authorize(conn->c_sasl_bindop, &authcDN, "bind") != LDAP_SUCCESS ||\n\t\t(!BER_BVISEMPTY(&authzDN) && sph_ldap_authorize(conn->c_sasl_bindop, &authzDN, "bind") != LDAP_SUCCESS)) {\n\t\tsasl_seterror(sconn, 0, "not authorized");\n\t\treturn SASL_BADAUTH;\n\t}\n\tif (conn->c_sasl_bindop) {'],
	['int slap_sasl_open( Connection *conn, int reopen )', '#include "sph-plain-check.c"\n\nint slap_sasl_open( Connection *conn, int reopen )'],
	['SLAP_CALLOC( 5, sizeof(sasl_callback_t))', 'SLAP_CALLOC( 6, sizeof(sasl_callback_t))'],
	[
		'#define\tSTART( ctx, mech, cred, clen, resp, rlen, err )',
		`if (op->o_conn->c_tls_ssf < 128 && !BER_BVISEMPTY(&op->o_conn->c_sasl_bind_mech) &&
		!strcasecmp(op->o_conn->c_sasl_bind_mech.bv_val, "PLAIN")) {
		send_ldap_error(op, rs, LDAP_CONFIDENTIALITY_REQUIRED, "TLS is required for PLAIN");
		return rs->sr_err;
	}

#define\tSTART( ctx, mech, cred, clen, resp, rlen, err )`
	],
	[
		'rs->sr_err = slap_sasl_err2ldap( sc ),\n\t\tsend_ldap_result( op, rs );',
		`rs->sr_err = slap_sasl_err2ldap( sc );
		if (sc == SASL_NOMECH && !BER_BVISEMPTY(&op->o_conn->c_sasl_bind_mech) &&
			!strcasecmp(op->o_conn->c_sasl_bind_mech.bv_val, "EXTERNAL")) {
			const char *external_id = NULL;
			(void) sasl_getprop(ctx, SASL_AUTH_EXTERNAL, (void *)&external_id);
			if (!external_id || !external_id[0]) {
				rs->sr_err = LDAP_INAPPROPRIATE_AUTH;
				rs->sr_text = "External credentials are required";
			}
		}
		send_ldap_result( op, rs );`
	],
	['session_callbacks[cb].id = SASL_CB_LIST_END;', 'session_callbacks[cb].id = SASL_CB_SERVER_USERDB_CHECKPASS;\n\t\tsession_callbacks[cb].proc = (slap_sasl_cb_ft)&sph_sasl_checkpass;\n\t\tsession_callbacks[cb++].context = conn;\n\n\t\tsession_callbacks[cb].id = SASL_CB_LIST_END;']
];
for (const [before, after] of edits) {
	if (source.split(before).length !== 2) throw new Error('OpenLDAP SASL source boundary differs');
	source = source.replace(before, after);
}
writeFileSync(path, '/* SPH modified 2026-11-16 and 2026-11-22. SASL authorization, mechanisms, PLAIN verification and TLS channel bindings. */\n' + source);

const clientPath = '/sources/openldap-2.6.16/libraries/libldap/cyrus.c';
const clientOriginal = readFileSync(clientPath);
if (createHash('sha256').update(clientOriginal).digest('hex') !== 'a6f168dbd6b5c38e1163251a853d56eddb7a88a19c94651e8ffc0a7aaa893bd0') {
	throw new Error('Unreviewed OpenLDAP channel-binding source');
}
const clientSource = clientOriginal.toString('utf8');
const before = `cb = ldap_memalloc( sizeof(*cb) + plen + cbv.bv_len );
\tcb->len = plen + cbv.bv_len;
\tcb->data = cb_data = (unsigned char *)(cb+1);
\tmemcpy( cb_data, prefix, plen );
\tmemcpy( cb_data + plen, cbv.bv_val, cbv.bv_len );
\tcb->name = "ldap";`;
const after = `cb = ldap_memalloc( sizeof(*cb) + cbv.bv_len );
\tcb->len = cbv.bv_len;
\tcb->data = cb_data = (unsigned char *)(cb+1);
\tmemcpy( cb_data, cbv.bv_val, cbv.bv_len );
\tcb->name = type == LDAP_OPT_X_SASL_CBINDING_TLS_ENDPOINT
\t\t? "tls-server-end-point" : "tls-unique";`;
const saslLimitsBefore = [
	'\tber_len_t maxbuf;',
	'',
	'\tsasl_getprop( sasl_context, SASL_MAXOUTBUF,',
	'\t\t      (SASL_CONST void **)(char *) &maxbuf );',
	'',
	'\t*min_send = SASL_MIN_BUFF_SIZE;',
	'\t*max_send = maxbuf;',
	'\t*max_recv = SASL_MAX_BUFF_SIZE;'
].join('\n');
const saslLimitsAfter = [
	'\tconst void *peer_max = NULL;',
	'\tconst void *security_props = NULL;',
	'\tconst sasl_security_properties_t *props;',
	'',
	'\t*min_send = SASL_MIN_BUFF_SIZE;',
	'\t*max_send = *max_recv = 0;',
	'\tif ( sasl_getprop( sasl_context, SASL_MAXOUTBUF, &peer_max ) != SASL_OK ||',
	'\t\tsasl_getprop( sasl_context, SASL_SEC_PROPS, &security_props ) != SASL_OK ||',
	'\t\t!peer_max || !security_props ) return;',
	'',
	'\tprops = security_props;',
	'\t*max_send = *(const unsigned *)peer_max;',
	'\t*max_recv = props->maxbufsize <= SASL_MAX_BUFF_SIZE',
	'\t\t? props->maxbufsize : SASL_MAX_BUFF_SIZE;'
].join('\n');
let clientModified = clientSource;
for (const [from, to] of [[before, after], [saslLimitsBefore, saslLimitsAfter]]) {
	if (clientModified.split(from).length !== 2) throw new Error('OpenLDAP Cyrus adapter boundary differs');
	clientModified = clientModified.replace(from, to);
}
writeFileSync(clientPath, '/* SPH modified 2026-11-16 and 2026-11-22. RFC 5929 channel bindings and SASL layer limits. */\n' + clientModified);

const coreFiles = [
	{
		path: '/sources/openldap-2.6.16/libraries/libldap/sasl.c',
		hash: 'ed8908a2a70dbca24fa074f6846bfc4fc1497dcca6c3bba2f731ebe10d82b56e',
		notice: 'SPH modified 2026-11-22. Enforce the active SASL receive limit from the length header.',
		before: '\tsize = buf[0] << 24\n\t\t| buf[1] << 16\n\t\t| buf[2] << 8\n\t\t| buf[3];',
		after: '\tsize = (ber_len_t)buf[0] << 24\n\t\t| (ber_len_t)buf[1] << 16\n\t\t| (ber_len_t)buf[2] << 8\n\t\t| buf[3];',
		extra: [
			['\tif ( size > p->max_recv ) {\n\t\t/* somebody is trying to mess me up. */', '\tif ( !p->max_recv || size > p->max_recv ) {'],
			['\t\tsize = 16; /* this should lead to an error. */', '\t\treturn 0;'],
			['\t/* Grow the packet buffer if necessary */',
			 '\tif ( !ret ) {\n\t\tsock_errset(EIO);\n\t\treturn -1;\n\t}\n\n\t/* Grow the packet buffer if necessary */'],
			['\t/* Is there anything left in the buffer? */\n\tif ( p->buf_out.buf_ptr',
			 '\tif ( !p->max_send ) {\n\t\tsock_errset(EIO);\n\t\treturn -1;\n\t}\n\n\t/* Is there anything left in the buffer? */\n\tif ( p->buf_out.buf_ptr'],
			['\tlen2 = p->max_send - 100;\t/* For safety margin */', '\t/* Cyrus supplies the plaintext limit after accounting for wrapping. */\n\tlen2 = p->max_send;']
		]
	},
	{
		// RFC 3296 section 5.6: a newSuperior that is a referral object
		// affects another DSA.
		path: '/sources/openldap-2.6.16/servers/slapd/back-mdb/modrdn.c',
		hash: 'a0cc621452737e3047542445ab0314723a985b3999c67ebc8238e00650ce57db',
		notice: 'SPH modified 2026-11-22. A referral newSuperior returns affectsMultipleDSAs.',
		before: '\t\t\t\trs->sr_text = "new superior is a referral";\n\t\t\t\trs->sr_err = LDAP_OTHER;',
		after: '\t\t\t\trs->sr_text = "new superior is a referral";\n\t\t\t\trs->sr_err = LDAP_AFFECTS_MULTIPLE_DSAS;'
	},
	{
		// RFC 9325 sections 3.4 and 3.5: OpenSSL would keep one ticket key for the
		// life of the process. Resume from the server session cache instead, and
		// do not accept TLS 1.2 renegotiation, which channel bindings rely on.
		path: '/sources/openldap-2.6.16/libraries/libldap/tls_o.c',
		hash: '9c190786bf935dc362e8e35227327923d98db60faeb6ea1b7561ba562ae2cd19',
		notice: 'SPH modified 2026-11-22. No session tickets, renegotiation or TLS compression.',
		before: '\tSSL_CTX_set_options( ctx, SSL_OP_CIPHER_SERVER_PREFERENCE );\n\treturn 0;',
		after: '\tSSL_CTX_set_options( ctx, SSL_OP_CIPHER_SERVER_PREFERENCE );\n\tSSL_CTX_set_options( ctx, SSL_OP_NO_TICKET | SSL_OP_NO_RENEGOTIATION | SSL_OP_NO_COMPRESSION );\n\treturn 0;'
	},
	{
		// RFC 4516 section 2.1: rewritten referral URLs keep the original
		// percent-encoded extensions, including an encoded NUL in a value.
		path: '/sources/openldap-2.6.16/servers/slapd/referral.c',
		hash: '32ec01d8634629376d26227505270187486a00d45756a110b91942a6ba613e3c',
		notice: 'SPH modified 2026-11-22. Rewritten referrals keep the original URL extensions.',
		before: 'BerVarray referral_rewrite(',
		after: `/* Return the extensions of an LDAP URL, after its fourth question mark. */
static char *sph_url_extensions( char *url )
{
	char *cursor = strstr( url, "://" );
	int marks = 0;
	if ( cursor == NULL ) return NULL;
	for ( cursor += 3; *cursor; cursor++ ) {
		if ( *cursor == '?' && ++marks == 4 ) return cursor + 1;
	}
	return NULL;
}

BerVarray referral_rewrite(`,
		extra: [
			['\t\tjv->bv_val = ldap_url_desc2str( url );\n\t\tif ( jv->bv_val != NULL ) {\n\t\t\tjv->bv_len = strlen( jv->bv_val );\n', `\t\tjv->bv_val = ldap_url_desc2str( url );
\t\tif ( jv->bv_val != NULL && url->lud_exts != NULL ) {
\t\t\tchar *raw = sph_url_extensions( iv->bv_val );
\t\t\tchar *made = sph_url_extensions( jv->bv_val );
\t\t\tif ( raw != NULL && made != NULL && strcmp( raw, made ) != 0 ) {
\t\t\t\tsize_t head = made - jv->bv_val;
\t\t\t\tchar *joined = ber_memalloc( head + strlen( raw ) + 1 );
\t\t\t\tif ( joined != NULL ) {
\t\t\t\t\tAC_MEMCPY( joined, jv->bv_val, head );
\t\t\t\t\tstrcpy( joined + head, raw );
\t\t\t\t\tldap_memfree( jv->bv_val );
\t\t\t\t\tjv->bv_val = joined;
\t\t\t\t}
\t\t\t}
\t\t}
\t\tif ( jv->bv_val != NULL ) {
\t\t\tjv->bv_len = strlen( jv->bv_val );
`]
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/schema_check.c',
		hash: '8828d0b56e4470f6fdd601fd6f63733df9a3b0ac160b7c120b6a2e89ec1d65f8',
		notice: 'SPH modified 2026-11-21 and 2026-11-22. BER naming, RDN protection and superclass handling.',
		before: 'static int entry_naming_check(\n\tEntry *e,',
		after: 'static int entry_naming_check(\n\tOperation *op,\n\tEntry *e,',
		extra: [
			['static char * oc_check_required(', `/* RFC 4512 section 3.3 protects a superclass of a remaining class. */
static int sph_check_superclass_deletes(Operation *op, ObjectClass **classes, int *changed, const char **text)
{
	Modifications *change;

	if ( op->o_tag != LDAP_REQ_MODIFY ) return LDAP_SUCCESS;
	for ( change = op->orm_modlist; change; change = change->sml_next ) {
		struct berval *value;
		if ( change->sml_desc != slap_schema.si_ad_objectClass ) continue;
		*changed = 1;
		if ( change->sml_op != LDAP_MOD_DELETE || !change->sml_values ) continue;
		for ( value = change->sml_values; !BER_BVISNULL(value); value++ ) {
			ObjectClass *removed = oc_bvfind(value);
			ObjectClass **remaining;
			int has_subclass = 0;

			if ( !removed ) continue;
			for ( remaining = classes; *remaining && *remaining != removed; remaining++ ) {
				if ( is_object_subclass(removed, *remaining) ) has_subclass = 1;
			}
			if ( !*remaining && has_subclass ) {
				*text = "Cannot delete a superclass of a remaining objectClass value";
				return LDAP_OBJECT_CLASS_VIOLATION;
			}
		}
	}
	return LDAP_SUCCESS;
}

static int sph_include_class_ancestors(Attribute *attribute, ObjectClass *current)
{
	ObjectClass **parent;
	if ( !current || !current->soc_sups ) return LDAP_SUCCESS;
	for ( parent = current->soc_sups; *parent; parent++ ) {
		unsigned i;
		for ( i = 0; i < attribute->a_numvals; i++ ) {
			if ( oc_bvfind(&attribute->a_vals[i]) == *parent ) break;
		}
		if ( i < attribute->a_numvals ) continue;
		/* The objectClass attribute uses the same raw and matching values. */
		if ( attr_valadd(attribute, &(*parent)->soc_cname, NULL, 1) != LDAP_SUCCESS ||
			sph_include_class_ancestors(attribute, *parent) != LDAP_SUCCESS )
			return LDAP_OTHER;
	}
	return LDAP_SUCCESS;
}

static int sph_expand_object_classes(Attribute *attribute, ObjectClass **classes)
{
	for ( ; *classes; classes++ ) {
		if ( sph_include_class_ancestors(attribute, *classes) != LDAP_SUCCESS ) return LDAP_OTHER;
	}
	return LDAP_SUCCESS;
}

static char * oc_check_required(`],
			['\tint extensible = 0;', '\tint extensible = 0;\n\tint sph_classes_changed = add;'],
			['\tif ( asc == NULL && add ) {', '\trc = sph_check_superclass_deletes(op, socs, &sph_classes_changed, text);\n\tif ( rc != LDAP_SUCCESS ) goto done;\n\n\tif ( asc == NULL && add ) {'],
			['done:\n\tslap_sl_free( socs, op->o_tmpmemctx );', `done:
	if ( rc == LDAP_SUCCESS && sph_classes_changed ) {
		rc = sph_expand_object_classes(aoc, socs);
		if ( rc != LDAP_SUCCESS ) *text = "Unable to include implicit object classes";
	}
	slap_sl_free( socs, op->o_tmpmemctx );`],
			['entry_naming_check(\n\tEntry *e,', 'entry_naming_check(\n\tOperation *op,\n\tEntry *e,'],
			['rc = entry_naming_check( e, manage, add, text, textbuf, textlen );', 'rc = entry_naming_check( op, e, manage, add, text, textbuf, textlen );'],
			['\t\t\t} else {\n\t\t\t\trc = LDAP_NAMING_VIOLATION;\n\t\t\t}\n\n\t\t} else {',
				'\t\t\t} else {\n\t\t\t\trc = op && op->o_tag == LDAP_REQ_MODIFY\n\t\t\t\t\t? LDAP_NOT_ALLOWED_ON_RDN : LDAP_NAMING_VIOLATION;\n\t\t\t}\n\n\t\t} else {'],
			['\t\t\t\tif ( !add ) {\n\t\t\t\t\trc = LDAP_NAMING_VIOLATION;\n\t\t\t\t}',
				`\t\t\t\tif ( !add ) {
					/* RFC 4511 section 4.6 identifies removed naming values. */
					if (op && op->o_tag == LDAP_REQ_MODIFY && !add_naming && rc == LDAP_NO_SUCH_ATTRIBUTE)
						rc = LDAP_NOT_ALLOWED_ON_RDN;
					else
						rc = LDAP_NAMING_VIOLATION;
				}`],
			['\t\tif( ava->la_flags & LDAP_AVA_BINARY ) {\n\t\t\tsnprintf( textbuf, textlen, \n\t\t\t\t"value of naming attribute \'%s\' in unsupported BER form",\n\t\t\t\tava->la_attr.bv_val );\n\t\t\trc = LDAP_NAMING_VIOLATION;\n\t\t\tbreak;\n\t\t}\n\n', ''],
			['\t\tif( desc->ad_type->sat_usage ) {', `\t\tif (ava->la_flags & LDAP_AVA_BINARY) {
			struct berval decoded = BER_BVNULL;
			rc = sph_dn_ber_value(desc, &ava->la_value, &decoded, NULL);
			if (rc != LDAP_SUCCESS) {
				snprintf(textbuf, textlen, "invalid BER naming value");
				rc = LDAP_NAMING_VIOLATION;
				break;
			}
			if (ava->la_flags & LDAP_AVA_FREE_VALUE) ber_memfree(ava->la_value.bv_val);
			ava->la_value = decoded;
			ava->la_flags &= ~LDAP_AVA_BINARY;
			ava->la_flags |= LDAP_AVA_STRING | LDAP_AVA_FREE_VALUE;
		}
		if( desc->ad_type->sat_usage ) {`]
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/dn.c',
		hash: '78c5a2a97add39d0379c478efaf46cd08bdbcb7a9c9dbf8da46cf191651dce9b',
		before: '#include "lutil.h"',
		after: '#include "lutil.h"\n#include "sph-dn-ber.c"',
		extra: [
			[
				'\t\tif( ava->la_flags & LDAP_AVA_BINARY ) {\n\t\t\t/* AVA is binary encoded, not supported */\n\t\t\treturn LDAP_INVALID_SYNTAX;\n\n\t\t\t/* Do not allow X-ORDERED \'VALUES\' naming attributes */\n\t\t} else if( ad->ad_type->sat_flags & SLAP_AT_ORDERED_VAL ) {',
				`\t\tif( ava->la_flags & LDAP_AVA_BINARY ) {
			struct berval decoded = BER_BVNULL;
			rc = sph_dn_ber_value(ad, &ava->la_value, &decoded, ctx);
			if (rc != LDAP_SUCCESS) return rc;
			if (ava->la_flags & LDAP_AVA_FREE_VALUE)
				ber_memfree_x(ava->la_value.bv_val, ctx);
			ava->la_value = decoded;
			ava->la_flags &= ~LDAP_AVA_BINARY;
			ava->la_flags |= LDAP_AVA_STRING | LDAP_AVA_FREE_VALUE;
		}
		/* Apply the same syntax, pretty and matching rules to decoded AVAs. */
		if( ad->ad_type->sat_flags & SLAP_AT_ORDERED_VAL ) {`
			],
			['\t\t/* reject empty values */', `\t\tif (strcmp(ad->ad_type->sat_syntax->ssyn_oid, "1.3.6.1.4.1.1466.115.121.1.40") == 0 &&
			(BER_BVISEMPTY(&ava->la_value) || slap_schema.si_syn_directoryString->ssyn_validate(
				slap_schema.si_syn_directoryString, &ava->la_value) != LDAP_SUCCESS)) {
			struct berval encoded = BER_BVNULL;
			rc = sph_dn_ber_octets(&ava->la_value, &encoded, ctx);
			if (rc != LDAP_SUCCESS) return rc;
			if (ava->la_flags & LDAP_AVA_FREE_VALUE) ber_memfree_x(ava->la_value.bv_val, ctx);
			ava->la_value = encoded;
			ava->la_flags &= ~(LDAP_AVA_STRING | LDAP_AVA_NONPRINTABLE);
			ava->la_flags |= LDAP_AVA_BINARY | LDAP_AVA_FREE_VALUE;
		}
		/* reject empty values */`]
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/cancel.c',
		hash: 'e494c95e2e711d14fa6a504b6c94676d13a523e68a8c3cbc877c2d2c0160ef59',
		before: '\t\t\t|| o->o_tag == LDAP_REQ_ABANDON ) {',
		after: '\t\t\t|| o->o_tag == LDAP_REQ_ABANDON\n\t\t\t|| (o->o_tag == LDAP_REQ_EXTENDED &&\n\t\t\t\t(bvmatch(&o->ore_reqoid, &slap_EXOP_CANCEL) ||\n\t\t\t\t bvmatch(&o->ore_reqoid, &slap_EXOP_START_TLS) ||\n\t\t\t\t bvmatch(&o->ore_reqoid, &slap_EXOP_MODIFY_PASSWD)))) {',
		extra: [
			['op->o_cancel = SLAP_CANCEL_DONE;\n\t\treturn LDAP_SUCCESS;', '/* RFC 3909 forbids cancelling a Cancel operation itself. */\n\t\treturn LDAP_CANNOT_CANCEL;'],
			['int cancel_extop(', [
				'int sph_ldap_cancel_same_owner(const Operation *request, const Operation *target)',
				'{',
				'\treturn request->o_sph_cancel_owner.bv_val && target->o_sph_cancel_owner.bv_val &&',
				'\t\tbvmatch(&request->o_sph_cancel_owner, &target->o_sph_cancel_owner);',
				'}',
				'',
				'int cancel_extop('
			].join('\n')],
			['\t\t\trc = LDAP_CANNOT_CANCEL;\n\t\t\trs->sr_text = "too busy for Cancel, try Abandon instead";',
			 '\t\t\t/* A queued operation has not established its effective identity. */\n\t\t\trc = LDAP_NO_SUCH_OPERATION;\n\t\t\trs->sr_text = "message ID not found";'],
			['\tif ( o == NULL ) {',
			 '\tif ( o == NULL || !sph_ldap_cancel_same_owner(op, o) ) {']
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/at.c',
		hash: '0793e8010f9b71d4a25fdf718e2e36b9d47021db4070bc69d32d72efb10d5e55',
		before: '\t\tif ( ldap_attributetype2bv( &at->sat_atype, &val ) == NULL ) {',
		after: [
			'\t\tLDAPAttributeType published = at->sat_atype;',
			'\t\t/* Retain type metadata without referring clients to unpublished rules. */',
			'\t\tif (!sph_schema_rule_published(published.at_equality_oid)) published.at_equality_oid = NULL;',
			'\t\tif (!sph_schema_rule_published(published.at_ordering_oid)) published.at_ordering_oid = NULL;',
			'\t\tif (!sph_schema_rule_published(published.at_substr_oid)) published.at_substr_oid = NULL;',
			'\t\tif ( ldap_attributetype2bv( &published, &val ) == NULL ) {'
		].join('\n')
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/mr.c',
		hash: '74767b71f66c676022a11d6d604eb77addb8699e2a3ae83c1cead0ba1cb4903f',
		before: 'int mr_schema_info( Entry *e )',
		after: [
			'static int matching_rule_published(const MatchingRule *rule)',
			'{',
			'\treturn rule && !(rule->smr_usage & SLAP_MR_HIDE) && rule->smr_match;',
			'}',
			'',
			'int sph_schema_rule_published(const char *name)',
			'{',
			'\treturn name && matching_rule_published(mr_find(name));',
			'}',
			'',
			'int mr_schema_info( Entry *e )'
		].join('\n'),
		extra: [
			[
				'\t\tif ( mr->smr_usage & SLAP_MR_HIDE ) {\n\t\t\t/* skip hidden rules */\n\t\t\tcontinue;\n\t\t}\n\n\t\tif ( ! mr->smr_match ) {\n\t\t\t/* skip rules without matching functions */\n\t\t\tcontinue;\n\t\t}',
				'\t\tif (!matching_rule_published(mr)) continue;'
			],
			['assert( !( mru->smru_usage & SLAP_MR_HIDE ) );', 'if (!matching_rule_published(mru->smru_mr)) continue;']
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/slap.h',
		hash: 'd60cf036b9b0c47ccfcbae2ef8081fd4b3d4269b8d826548fb241bc43d95bce4',
		before: '#include "proto-slap.h"',
		after: '#include "proto-slap.h"\nLDAP_SLAPD_F(int) sph_ldap_authorize(Operation *, struct berval *, const char *);\nLDAP_SLAPD_F(int) sph_ldap_capture_credentials(Operation *, Entry *);\nLDAP_SLAPD_F(void) sph_ldap_reset_credentials(Connection *);\nLDAP_SLAPD_F(void) sph_ldap_set_authorizer(int (*)(Operation *, struct berval *, const char *), int (*)(Operation *, Entry *));',
		extra: [
			['struct Operation {', 'struct Operation {\n\t/* Only syncprov can identify its own internal CSN predicate. */\n\tFilter *o_sph_sync_filter;\n\t/* Immutable authorization snapshot owned by a detached Sync operation. */\n\tvoid *o_sph_sync_context;\n\tunsigned char o_sph_sync_digest[32];\n\tunsigned o_sph_sync_bound;'],
			['\tchar o_do_not_cache;', '\t/* Published once under c_mutex after successful control processing. */\n\tstruct berval o_sph_cancel_owner;\n\tchar o_do_not_cache;'],
			['#include "proto-slap.h"', '#include "proto-slap.h"\nLDAP_SLAPD_F(int) sph_ldap_cancel_same_owner(const Operation *, const Operation *);'],
			['AttributeDescription *si_ad_structuralObjectClass;', 'AttributeDescription *si_ad_structuralObjectClass;\n\tAttributeDescription *si_ad_governingStructureRule;'],
			['struct Connection {', 'struct Connection {\n\t/* SPH credential generations captured during Bind, protected by c_sph_mutex. */\n\tldap_pvt_thread_mutex_t c_sph_mutex;\n\tchar c_sph_subject_keys[2][37];\n\tunsigned long c_sph_versions[2];\n\tunsigned c_sph_subject_count;'],
			['#include "proto-slap.h"', '#include "proto-slap.h"\nLDAP_SLAPD_F(int) sph_ldap_authorize_access(Operation *, Entry *, AttributeDescription *, slap_access_t);\nLDAP_SLAPD_F(void) sph_ldap_set_access_authorizer(int (*)(Operation *, Entry *, AttributeDescription *, slap_access_t));\nLDAP_SLAPD_F(void) sph_ldap_set_sync_policy(void *(*)(Operation *), void (*)(void *), int (*)(Operation *), int (*)(Operation *, void *));\nLDAP_SLAPD_F(void *) sph_ldap_retain_search_policy(Operation *);\nLDAP_SLAPD_F(void) sph_ldap_release_search_policy(void *);\nLDAP_SLAPD_F(int) sph_ldap_match_search_policy(Operation *, void *);\nLDAP_SLAPD_F(void) sph_ldap_retain_sync_policy(Operation *, Operation *);\nLDAP_SLAPD_F(void) sph_ldap_release_sync_policy(Operation *);\nLDAP_SLAPD_F(int) sph_ldap_check_sync_policy(Operation *);\nLDAP_SLAPD_F(int) sph_dn_ber_value(AttributeDescription *, struct berval *, struct berval *, void *);\nLDAP_SLAPD_F(int) sph_schema_rule_published(const char *);']
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/operation.c',
		hash: 'd15b5bf085704a9b36aac96e172592d49a5219ba843533ae2caace723dd3100e',
		before: '\top->o_tag = tag;',
		after: '\top->o_tag = tag;\n\top->o_sph_sync_filter = NULL;\n\top->o_sph_sync_context = NULL;\n\top->o_sph_sync_bound = 0;\n\tBER_BVZERO(&op->o_sph_cancel_owner);',
		extra: [
			['\tif ( !BER_BVISNULL( &op->o_dn ) ) {', '\tber_memfree(op->o_sph_cancel_owner.bv_val);\n\tif ( !BER_BVISNULL( &op->o_dn ) ) {']
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/limits.c',
		hash: 'd78addaeac9c1c59ca8158adf13b8f83429db33ec258535b960d8b93165d65ab',
		before: '\t\t\tif ( op->ors_limit->lms_s_pr > 0\n\t\t\t\t&& ps->ps_size > op->ors_limit->lms_s_pr )\n\t\t\t{',
		after: `\t\t\t/* Treat a noncritical page size as a requested upper bound. */
\t\t\tif (op->ors_limit->lms_s_pr > 0 && ps->ps_size > op->ors_limit->lms_s_pr &&
\t\t\t\tget_pagedresults(op) != SLAP_CONTROL_CRITICAL) {
\t\t\t\tps->ps_size = op->ors_limit->lms_s_pr;
\t\t\t}
\t\t\tif ( op->ors_limit->lms_s_pr > 0
\t\t\t\t&& ps->ps_size > op->ors_limit->lms_s_pr )
\t\t\t{`
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/filterentry.c',
		hash: '8cdd69fa416d688314266419507096ee2187183c56a9c2d5d4c6c0cd1c23aa77',
		before: 'test_filter(\n    Operation\t*op,\n    Entry\t*e,\n    Filter\t*f )\n{\n\tint\trc;',
		after: 'test_filter(\n    Operation\t*op,\n    Entry\t*e,\n    Filter\t*f )\n{\n\tint\trc;\n\t/* A provider-created CSN predicate is separate from the client filter. */\n\tif (op && !op->o_is_auth_check && op->o_sph_sync_filter == f) {\n\t\tOperation internal = *op;\n\t\tinternal.o_is_auth_check = 1;\n\t\tinternal.o_sph_sync_filter = NULL;\n\t\treturn test_filter(&internal, e, f);\n\t}'
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/overlays/syncprov.c',
		hash: 'f8c30133919ec1e6bac285658690f0df5737958ae0e2bd58d979ea82b38d07d3',
		notice: 'SPH modified 2026-11-21 and 2026-11-22. Context-bound Sync, persistent search lifecycle and referral responses.',
		before: '\t\tfava->f_ava->aa_desc = slap_schema.si_ad_entryCSN;',
		after: '\t\tfava->f_ava->aa_desc = slap_schema.si_ad_entryCSN;\n\t\top->o_sph_sync_filter = fava;',
		extra: [
			['so->s_op->o_msgid == op->orn_msgid ) {',
			 'so->s_op->o_msgid == op->orn_msgid ) {\n\t\t\t\tif ( op->o_tag != LDAP_REQ_ABANDON && !sph_ldap_cancel_same_owner(op, so->s_op) ) {\n\t\t\t\t\tso = NULL;\n\t\t\t\t\tbreak;\n\t\t\t\t}'],
			['\t\top->o_ndn.bv_len + 1 +\n\t\tso->s_filterstr.bv_len + 1;',
			 '\t\top->o_ndn.bv_len + 1 +\n\t\top->o_sph_cancel_owner.bv_len + 1 +\n\t\tso->s_filterstr.bv_len + 1;'],
			['\top2->o_dn = op2->o_ndn;',
			 '\top2->o_dn = op2->o_ndn;\n\tif ( !BER_BVISNULL(&op->o_sph_cancel_owner) ) {\n\t\top2->o_sph_cancel_owner = op->o_sph_cancel_owner;\n\t\top2->o_sph_cancel_owner.bv_val = ptr;\n\t\tmemcpy(ptr, op->o_sph_cancel_owner.bv_val, op->o_sph_cancel_owner.bv_len);\n\t\tptr += op->o_sph_cancel_owner.bv_len;\n\t\t*ptr++ = 0;\n\t}'],
			['\tcase LDAP_SYNC_ADD:\n\t\tif ( ri->ri_isref', '\tcase LDAP_SYNC_ADD:\n\tcase LDAP_SYNC_MODIFY:\n\t\tif ( ri->ri_isref'],
			['\t\t/* fallthru */\n\tcase LDAP_SYNC_MODIFY:\n\t\tDebug', '\t\tDebug'],
			['/* Build a LDAPsync intermediate state control */', '#include "sph-sync-cookie.c"\n\n/* Build a LDAPsync intermediate state control */'],
			['ber_printf( ber, "{eOON}",\n\t\t\tentry_sync_state, &entryuuid_bv, cookie );', 'ber_printf(ber, "{eO", entry_sync_state, &entryuuid_bv);\n\t\tsph_sync_put_cookie(op, ber, 0, cookie);\n\t\tber_printf(ber, "N}");'],
			['\n\t\tber_printf( ber, "O", cookie );', '\n\t\tsph_sync_put_cookie(op, ber, 0, cookie);'],
			['ber_printf( ber, "tO", type, cookie );', 'sph_sync_put_cookie(op, ber, type, cookie);'],
			['ber_printf( ber, "O", cookie );\n\t\t\t}\n\t\t\tif ( refreshDone', 'sph_sync_put_cookie(op, ber, 0, cookie);\n\t\t\t}\n\t\t\tif ( refreshDone'],
			['ber_printf( ber, "O", cookie );\n\t\t\t}\n\t\t\tif ( refreshDeletes', 'sph_sync_put_cookie(op, ber, 0, cookie);\n\t\t\t}\n\t\t\tif ( refreshDeletes'],
			['\tint fscope;\t/* if TRUE then fdn is within the psearch scope */\n} fbase_cookie;', '\tint fscope;\t/* if TRUE then fdn is within the psearch scope */\n\tint fsph_committed;\t/* the backend transaction of op has completed */\n} fbase_cookie;'],
			['\t\tfop.o_extra = op->o_extra;', '\t\t/* A committed write still lists its finished backend transaction. */\n\t\tif (fc->fsph_committed) {\n\t\t\tLDAP_SLIST_INIT(&fop.o_extra);\n\t\t} else {\n\t\t\tfop.o_extra = op->o_extra;\n\t\t}'],
			['\t\tfc.fss = &so;\n\t\tfc.fbase = 0;', '\t\tfc.fss = &so;\n\t\tfc.fbase = 0;\n\t\tfc.fsph_committed = 0;'],
			['\t\tfc.fss = ss;\n\t\tfc.fbase = 0;', '\t\tfc.fss = ss;\n\t\tfc.fbase = 0;\n\t\tfc.fsph_committed = !saveit;'],
			['\t\t/* If the base of the search is missing, signal a refresh */', [
				'\t\t/* After a committed move or removal, validate affected bases now. */',
				'\t\tif (!saveit && (op->o_tag == LDAP_REQ_MODRDN || op->o_tag == LDAP_REQ_DELETE) &&',
				'\t\t\t(dnIsSuffix(&ss->s_base, &op->o_req_ndn) || dnIsSuffix(&ss->s_op->o_req_ndn, &op->o_req_ndn))) {',
				'\t\t\tldap_pvt_thread_mutex_lock(&ss->s_mutex);',
				'\t\t\tss->s_flags |= PS_FIND_BASE;',
				'\t\t\tldap_pvt_thread_mutex_unlock(&ss->s_mutex);',
				'\t\t}',
				'\t\t/* If the base of the search is missing, signal a refresh */'
			].join('\n')],
			['\t\t\tSlapReply rs = {REP_RESULT};\n\t\t\tsend_ldap_error( ss->s_op, &rs, LDAP_SYNC_REFRESH_REQUIRED,\n\t\t\t\t"search base has changed" );\n\t\t\tsnext = ss->s_next;\n\t\t\tif ( syncprov_drop_psearch( ss, 1 ) )\n\t\t\t\t*pss = snext;\n\t\t\tgonext = 0;', [
				'\t\t\tSlapReply rs = {REP_RESULT};',
				'\t\t\t/* Finish exactly once, even while a write or queue task holds a reference.',
				'\t\t\t * A running queue task sends the final result after its current response. */',
				'\t\t\t*pss = ss->s_next;',
				'\t\t\tldap_pvt_thread_mutex_lock(&ss->s_mutex);',
				'\t\t\tif (ss->s_flags & PS_TASK_QUEUED) {',
				'\t\t\t\tss->s_sph_final = LDAP_SYNC_REFRESH_REQUIRED;',
				'\t\t\t\tsnext = NULL;',
				'\t\t\t} else {',
				'\t\t\t\tsnext = ss;',
				'\t\t\t}',
				'\t\t\tldap_pvt_thread_mutex_unlock(&ss->s_mutex);',
				'\t\t\tif (snext) {',
				'\t\t\t\tsend_ldap_error( ss->s_op, &rs, LDAP_SYNC_REFRESH_REQUIRED,',
				'\t\t\t\t\t"search base has changed" );',
				'\t\t\t\tss->s_op->o_abandon = 1;',
				'\t\t\t\tsyncprov_drop_psearch(ss, 1);',
				'\t\t\t}',
				'\t\t\tgonext = 0;'
			].join('\n')],
			['\t\tif ( !so->s_op->o_abandon ) {\n\n\t\t\tif ( sr->s_mode == LDAP_SYNC_NEW_COOKIE ) {',
				'\t\t/* A deferred final result stops queued responses without suppressing it. */\n\t\tif ( !so->s_op->o_abandon && !so->s_sph_final ) {\n\n\t\t\tif ( sr->s_mode == LDAP_SYNC_NEW_COOKIE ) {'],
			['\t\tif ( so->s_op->o_abandon )\n\t\t\tcontinue;', '\t\tif ( so->s_op->o_abandon || so->s_sph_final )\n\t\t\tcontinue;'],
			['\tint\t\ts_inuse;\t/* reference count */', '\tint\t\ts_inuse;\t/* reference count */\n\tint\t\ts_sph_final;\t/* final result owed by the running queue task */'],
			['\trc = syncprov_qplay( op, so );', [
				'\trc = syncprov_qplay( op, so );',
				'',
				'\t/* Send a deferred final result only after the last queued response. */',
				'\tif ( so->s_sph_final ) {',
				'\t\tSlapReply frs = { REP_RESULT };',
				'\t\tint code = so->s_sph_final;',
				'\t\tso->s_sph_final = 0;',
				'\t\tso->s_inuse--;',
				'\t\tso->s_flags &= ~PS_TASK_QUEUED;',
				'\t\tldap_pvt_thread_mutex_unlock( &so->s_mutex );',
				'\t\tif ( code == LDAP_CANCELLED ) {',
				'\t\t\tfrs.sr_err = LDAP_CANCELLED;',
				'\t\t\tsend_ldap_result( so->s_op, &frs );',
				'\t\t\t/* The Cancel operation releases the search after this acknowledgement. */',
				'\t\t\tso->s_op->o_cancel = SLAP_CANCEL_ACK;',
				'\t\t} else {',
				'\t\t\tsend_ldap_error( so->s_op, &frs, code, "search base has changed" );',
				'\t\t\tso->s_op->o_abandon = 1;',
				'\t\t\tsyncprov_drop_psearch(so, 1);',
				'\t\t}',
				'\t\treturn NULL;',
				'\t}'
			].join('\n')],
			['\t\t\tso->s_op->o_cancel = SLAP_CANCEL_ACK;\n\t\t\trs->sr_err = LDAP_CANCELLED;\n\t\t\tsend_ldap_result( so->s_op, rs );', [
				'\t\t\tint deferred = 0;',
				'\t\t\trs->sr_err = LDAP_CANCELLED;',
				'\t\t\t/* A running queue task sends canceled after its current response. */',
				'\t\t\tldap_pvt_thread_mutex_lock( &so->s_mutex );',
				'\t\t\tif ((so->s_flags & (PS_IS_DETACHED|PS_TASK_QUEUED)) == (PS_IS_DETACHED|PS_TASK_QUEUED)) {',
				'\t\t\t\tso->s_sph_final = LDAP_CANCELLED;',
				'\t\t\t\tdeferred = 1;',
				'\t\t\t}',
				'\t\t\tldap_pvt_thread_mutex_unlock( &so->s_mutex );',
				'\t\t\tif ( !deferred ) {',
				'\t\t\t\tso->s_op->o_cancel = SLAP_CANCEL_ACK;',
				'\t\t\t\tsend_ldap_result( so->s_op, rs );',
				'\t\t\t}'
			].join('\n')],
			['op2->o_tag = op->o_tag;', 'op2->o_tag = op->o_tag;\n\top2->o_sph_sync_bound = op->o_sph_sync_bound;\n\tmemcpy(op2->o_sph_sync_digest, op->o_sph_sync_digest, sizeof(op2->o_sph_sync_digest));'],
			['0, 1, &cookie, ( ss->ss_flags & SS_PRESENT ) ?  LDAP_SYNC_REFRESH_PRESENTS :', '0, 1, &cookie, (!srs->sr_state.ctxcsn || (ss->ss_flags & SS_PRESENT)) ? LDAP_SYNC_REFRESH_PRESENTS :'],
			['NULL, LDAP_SYNC_REFRESH_DELETES );', 'NULL, srs->sr_state.ctxcsn ? LDAP_SYNC_REFRESH_DELETES : LDAP_SYNC_REFRESH_PRESENTS );'],
			['syncprov_sendinfo( op, rs, ( ss->ss_flags & SS_PRESENT ) ?', 'syncprov_sendinfo( op, rs, (!srs->sr_state.ctxcsn || (ss->ss_flags & SS_PRESENT)) ?'],
			['\tif (!BER_BVISNULL(&cookie)) {\n\t\tber_dupbv_x( &sr->sr_state.octet_str, &cookie, op->o_tmpmemctx );\n\t\t/* If parse fails, pretend no cookie was sent */\n\t\tif ( slap_parse_sync_cookie( &sr->sr_state, op->o_tmpmemctx ) ||\n\t\t\tsr->sr_state.rid == -1 ) {\n\t\t\tif ( sr->sr_state.ctxcsn ) {\n\t\t\t\tber_bvarray_free_x( sr->sr_state.ctxcsn, op->o_tmpmemctx );\n\t\t\t\tsr->sr_state.ctxcsn = NULL;\n\t\t\t}\n\t\t\tsr->sr_state.numcsns = 0;\n\t\t}\n\t}', '\tif (!BER_BVISNULL(&cookie))\n\t\tber_dupbv_x(&sr->sr_state.octet_str, &cookie, op->o_tmpmemctx);'],
			['srs = op->o_controls[slap_cids.sc_LDAPsync];\n\tDebug( LDAP_DEBUG_SYNC, "%s syncprov_op_search: "', 'srs = op->o_controls[slap_cids.sc_LDAPsync];\n\tif (!sph_sync_open_cookie(op, &srs->sr_state.octet_str)) {\n\t\tsend_ldap_error(op, rs, LDAP_SYNC_REFRESH_REQUIRED, "A full synchronization is required.");\n\t\treturn rs->sr_err;\n\t}\n\t/* Verify the checkpoint before passing provider state to the native parser. */\n\tif (!BER_BVISNULL(&srs->sr_state.octet_str) &&\n\t\t(slap_parse_sync_cookie(&srs->sr_state, op->o_tmpmemctx) || srs->sr_state.rid == -1)) {\n\t\tber_bvarray_free_x(srs->sr_state.ctxcsn, op->o_tmpmemctx);\n\t\tsrs->sr_state.ctxcsn = NULL;\n\t\tsrs->sr_state.numcsns = 0;\n\t}\n\tDebug( LDAP_DEBUG_SYNC, "%s syncprov_op_search: "'],
			['rc = register_supported_control( LDAP_CONTROL_SYNC,', 'if (sodium_init() < 0) return LDAP_UNAVAILABLE;\n\trandombytes_buf(sph_sync_key, sizeof(sph_sync_key));\n\trc = register_supported_control( LDAP_CONTROL_SYNC,'],
			['op2->ors_filter = filter_dup( op2->ors_filter, NULL );', 'op2->ors_filter = filter_dup( op2->ors_filter, NULL );\n\top2->o_sph_sync_filter = NULL;\n\tsph_ldap_retain_sync_policy(op, op2);'],
			['\t\tch_free( so->s_op );', '\t\tsph_ldap_release_sync_policy(so->s_op);\n\t\tch_free( so->s_op );'],
			['\t\t\tif ( sr->s_mode == LDAP_SYNC_NEW_COOKIE ) {', '\t\t\t/* Revalidate before both entry and cookie notifications. */\n\t\t\trc = sph_ldap_check_sync_policy(op);\n\t\t\tif (rc != LDAP_SUCCESS) {\n\t\t\t\tSlapReply denied = { REP_RESULT };\n\t\t\t\tdenied.sr_err = rc;\n\t\t\t\tso->s_op->o_abandon = 1;\n\t\t\t\tsend_ldap_result(op, &denied);\n\t\t\t} else if ( sr->s_mode == LDAP_SYNC_NEW_COOKIE ) {'],
			['\t\tsyncprov_drop_psearch( so, 1 );', '\t\t/* This queue failure has no Abandon request to unlink the search. */\n\t\tif (so->s_si) {\n\t\t\tsyncops **sop;\n\t\t\tldap_pvt_thread_mutex_lock(&so->s_si->si_ops_mutex);\n\t\t\tfor (sop = &so->s_si->si_ops; *sop; sop = &(*sop)->s_next) {\n\t\t\t\tif (*sop == so) { *sop = so->s_next; break; }\n\t\t\t}\n\t\t\tldap_pvt_thread_mutex_unlock(&so->s_si->si_ops_mutex);\n\t\t}\n\t\tsyncprov_drop_psearch( so, 1 );']
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/acl.c',
		hash: 'd26e8d6502d35f0ff686d196100127e55c1dae583cde0a5781fe129ffcb6f82a',
		before: '\tif ( state != NULL ) {\n\t\tif ( state->as_desc == desc &&',
		after: '\t/* Apply SPH scope and attribute restrictions before native ACL caching. */\n\tif (!sph_ldap_authorize_access(op, e, desc, access)) {\n\t\tif (maskp) ACL_INIT(*maskp);\n\t\treturn 0;\n\t}\n\tif ( state != NULL ) {\n\t\tif ( state->as_desc == desc &&'
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/bind.c',
		hash: '6424488d523c05afe5e591a36fa4f8700cb0ad447bb04c1b61919841db570f8f',
		notice: 'SPH modified 2026-11-21 and 2026-11-22. Bind authorization and RFC 4513 SASL name handling.',
		before: '\tif( backend_check_restrictions( op, rs, NULL ) != LDAP_SUCCESS ) {',
		after: '\tif (sph_ldap_authorize(op, &op->o_req_ndn, "bind") != LDAP_SUCCESS) {\n\t\tsend_ldap_error(op, rs, LDAP_INVALID_CREDENTIALS, "Invalid credentials.");\n\t\tgoto cleanup;\n\t}\n\tif( backend_check_restrictions( op, rs, NULL ) != LDAP_SUCCESS ) {',
		extra: [
			['\trs->sr_err = dnPrettyNormal( NULL, &dn, &op->o_req_dn, &op->o_req_ndn,', '\t/* RFC 4513: the LDAP name is ignored for SASL Bind. */\n\tif ( op->orb_method == LDAP_AUTH_SASL ) BER_BVSTR(&dn, "");\n\trs->sr_err = dnPrettyNormal( NULL, &dn, &op->o_req_dn, &op->o_req_ndn,'],
			['/* mechanism changed between bind steps */', '/* mechanism changed between bind steps */\n\t\t\t\tsph_ldap_reset_credentials(op->o_conn);'],
			['op->o_conn->c_sasl_bind_in_progress = 0;', 'op->o_conn->c_sasl_bind_in_progress = 0;\n\t\tsph_ldap_reset_credentials(op->o_conn);']
		]
	},
	{
		path: '/sources/openldap-2.6.16/servers/slapd/connection.c',
		hash: '3a4ffeb9a5ba486a08b1a964b50b50e2a2a4af86c90a2179632a63d1c0c782ce',
		before: 'void connection2anonymous( Connection *c )\n{',
		after: 'void connection2anonymous( Connection *c )\n{\n\t/* Keep a SCRAM generation across its multi-packet handshake only. */\n\tif (!c->c_sasl_bind_in_progress) sph_ldap_reset_credentials(c);\n\t/* Paged-result cookies belong to the identity that received them. */\n\tmemset(&c->c_pagedresults_state, 0, sizeof(c->c_pagedresults_state));',
		extra: [
			['ldap_pvt_thread_mutex_init( &connections[i].c_mutex );', 'ldap_pvt_thread_mutex_init( &connections[i].c_mutex );\n\t\tldap_pvt_thread_mutex_init( &connections[i].c_sph_mutex );'],
			['ldap_pvt_thread_mutex_destroy( &connections[i].c_mutex );', 'ldap_pvt_thread_mutex_destroy( &connections[i].c_sph_mutex );\n\t\tldap_pvt_thread_mutex_destroy( &connections[i].c_mutex );'],
			['if ( (tag = ber_get_int( ber, &msgid )) != LDAP_TAG_MSGID ) {', '/* Reject reserved and negative IDs before allocating an operation. */\n\tif ( (tag = ber_get_int( ber, &msgid )) != LDAP_TAG_MSGID || msgid <= 0 ) {']
		]
	}
];
for (const file of coreFiles) {
	const original = readFileSync(file.path);
	if (createHash('sha256').update(original).digest('hex') !== file.hash) throw new Error('Unreviewed OpenLDAP authorization source');
	let source = original.toString('utf8');
	if (source.split(file.before).length !== 2) throw new Error('OpenLDAP authorization source boundary differs');
	source = source.replace(file.before, file.after);
	for (const [before, after] of file.extra ?? []) {
		if (source.split(before).length !== 2) throw new Error('OpenLDAP credential-generation source boundary differs');
		source = source.replace(before, after);
	}
	const notice = file.notice ?? 'SPH modified 2026-11-21. Reviewed protocol, authorization and synchronization fixes.';
	writeFileSync(file.path, '/* ' + notice + ' */\n' + source);
}

const schemaPath = '/sources/openldap-2.6.16/servers/slapd/schema_init.c';
const schemaOriginal = readFileSync(schemaPath);
if (createHash('sha256').update(schemaOriginal).digest('hex') !== 'a87a17f43478431ffe153488744fecdbec89f054f8588fd549e9812e95998ddb') throw new Error('Unreviewed OpenLDAP matching source');
let schema = schemaOriginal.toString('utf8');
const replacements = [
	['static int\nUTF8StringValidate(', 'static int\nUTF8StringNormalize(', `#include "sph-stringprep.c"

static int
UTF8StringValidate(Syntax *syntax, struct berval *input)
{
	if (BER_BVISEMPTY(input) && syntax == slap_schema.si_syn_directoryString) return LDAP_INVALID_SYNTAX;
	return sph_utf8_validate(input);
}

`],
	['static int\nUTF8StringNormalize(', 'static int\ndirectoryStringSubstringsMatch(', `static int
UTF8StringNormalize(slap_mask_t use, Syntax *syntax, MatchingRule *rule,
	struct berval *input, struct berval *output, void *context)
{
	(void)syntax;
	return sph_utf8_normalize(use, rule, input, output, context);
}

`],
	['static int\ndirectoryStringSubstringsMatch(', '#if defined(SLAPD_APPROX_INITIALS)\n#\tdefine SLAPD_APPROX_DELIMITER "._ "', `static int
directoryStringSubstringsMatch(int *match, slap_mask_t flags, Syntax *syntax,
	MatchingRule *rule, struct berval *value, void *asserted)
{
	(void)flags; (void)syntax; (void)rule;
	if (SLAP_MR_ASSOCIATED(rule, slap_schema.si_mr_caseIgnoreMatch) ||
		SLAP_MR_ASSOCIATED(rule, slap_schema.si_mr_caseExactMatch))
		return sph_substrings_match(match, value, (SubstringsAssertion *)asserted);
	return sph_legacy_substrings_match(match, flags, syntax, rule, value, asserted);
}

`]
];
for (const [before, end, replacement] of replacements) {
	if (schema.split(before).length !== 2 || schema.split(end).length !== 2) throw new Error('OpenLDAP matching source boundary differs');
	const start = schema.indexOf(before);
	const finish = schema.indexOf(end, start);
	if (finish < start) throw new Error('OpenLDAP matching source order differs');
	let legacy = '';
	if (before.includes('directoryStringSubstringsMatch')) {
		legacy = schema.slice(start, finish).replace('directoryStringSubstringsMatch', 'sph_legacy_substrings_match');
	} else if (before.includes('UTF8StringNormalize')) {
		legacy = schema.slice(start, finish).replace('UTF8StringNormalize', 'sph_legacy_utf8_normalize');
	}
	schema = schema.slice(0, start) + legacy + replacement + schema.slice(finish);
}
// Postal-list matching has a distinct line-boundary representation. Keep its
// native normalization/indexing pair until that family is qualified together.
const postalCall = 'rc = UTF8StringNormalize( usage, NULL, xmr, &lines[l], &nlines[l], ctx );';
if (schema.split(postalCall).length !== 2) throw new Error('OpenLDAP postal normalization boundary differs');
schema = schema.replace(postalCall, postalCall.replace('UTF8StringNormalize', 'sph_legacy_utf8_normalize'));
const directoryIndexBefore = 'NULL, UTF8StringNormalize, directoryStringSubstringsMatch,\n\t\toctetStringSubstringsIndexer, octetStringSubstringsFilter,';
if (schema.split(directoryIndexBefore).length !== 3) throw new Error('OpenLDAP substring index boundaries differ');
schema = schema.replaceAll(directoryIndexBefore,
	'NULL, UTF8StringNormalize, directoryStringSubstringsMatch,\n\t\tsph_substrings_indexer, octetStringSubstringsFilter,');
for (const [syntax, validation] of [['Enhanced Guide', 'sph_enhanced_guide_validate'], ['Guide', 'sph_guide_validate']]) {
	const definition = " DESC '" + syntax + "' )\",\n\t\t0, NULL, NULL, NULL},";
	if (schema.split(definition).length !== 2) throw new Error('OpenLDAP Guide syntax boundary differs');
	schema = schema.replace(definition, definition.replace('0, NULL, NULL, NULL', '0, NULL, ' + validation + ', NULL'));
}
const syntaxDefinitions = 'static slap_syntax_defs_rec syntax_defs[] = {';
if (schema.split(syntaxDefinitions).length !== 2) throw new Error('OpenLDAP syntax definitions boundary differs');
schema = schema.replace(syntaxDefinitions, '#include "sph-guide.c"\n\n' + syntaxDefinitions);
// Enable the legacy LDAP syntax with the native validator. RFC 4517 allows
// UTC Time without a differential, while Generalized Time still requires one.
const utcDeclaration = '#ifdef SUPPORT_OBSOLETE_UTC_SYNTAX\nstatic int\nutcTimeValidate(\n\tSyntax *syntax,\n\tstruct berval *in );';
if (schema.split(utcDeclaration).length !== 2) {
	throw new Error('OpenLDAP UTC Time syntax boundary differs');
}
schema = schema.replace(utcDeclaration, '#define SUPPORT_OBSOLETE_UTC_SYNTAX 1\n' + utcDeclaration);
writeFileSync(schemaPath, '/* SPH modified 2026-11-16 and 2026-11-22. RFC 4518 Unicode 3.2 preparation, substring boundaries and RFC 4517 syntax registration. */\n' + schema);

// LDAP INTEGER has no fixed decimal width. Use the existing OpenSSL bignum
// library for Modify-Increment instead of narrowing values to C long.
const modsPath = '/sources/openldap-2.6.16/servers/slapd/mods.c';
const modsOriginal = readFileSync(modsPath);
if (createHash('sha256').update(modsOriginal).digest('hex') !== '163e6b5f91f4c3f4fec2ee61b184f28c83bdd9ce0e32c39158baa577e61d2078') {
	throw new Error('Unreviewed OpenLDAP Modify-Increment source');
}
const modsIncludes = '#include <ac/string.h>';
const integerBranch = '\tif ( syn_oid && !strcmp( syn_oid, SLAPD_INTEGER_SYNTAX )) {';
const nonIntegerBranch = '\n\t} else {\n\t\tsnprintf( textbuf, textlen,\n\t\t\t"modify/increment:';
let modsSource = modsOriginal.toString('utf8');
if (modsSource.split(modsIncludes).length !== 2 || modsSource.split(integerBranch).length !== 2 ||
	modsSource.split(nonIntegerBranch).length !== 2) {
	throw new Error('OpenLDAP Modify-Increment boundary differs');
}
modsSource = modsSource.replace(modsIncludes, modsIncludes + '\n#include <openssl/bn.h>');
const integerStart = modsSource.indexOf(integerBranch);
const integerEnd = modsSource.indexOf(nonIntegerBranch, integerStart);
if (integerEnd < 0) throw new Error('OpenLDAP Modify-Increment source order differs');
modsSource = modsSource.slice(0, integerStart) + integerBranch + `
		const struct berval *delta = &mod->sm_values[0];
		BIGNUM *increment = NULL, *value = NULL;
		const char *error = "modify/increment: unable to add the integer";
		int i, rc = LDAP_OTHER;

		if ( !delta->bv_len || (ber_len_t) BN_dec2bn(&increment, delta->bv_val) != delta->bv_len ) {
			error = "modify/increment: invalid syntax of increment";
			rc = LDAP_INVALID_SYNTAX;
			goto done;
		}
		if ( BN_is_zero(increment) ) {
			rc = LDAP_SUCCESS;
			goto done;
		}
		for ( i = 0; !BER_BVISNULL(&a->a_nvals[i]); i++ ) {
			struct berval *stored = &a->a_nvals[i];
			char *decimal, *updated;
			size_t length;

			if ( !stored->bv_len || (ber_len_t) BN_dec2bn(&value, stored->bv_val) != stored->bv_len ) {
				error = "modify/increment: invalid syntax of original value";
				rc = LDAP_INVALID_SYNTAX;
				goto done;
			}
			if ( !BN_add(value, value, increment) ) goto done;
			decimal = BN_bn2dec(value);
			if ( !decimal ) goto done;
			length = strlen(decimal);
			updated = SLAP_REALLOC(stored->bv_val, length + 1);
			if ( updated ) {
				AC_MEMCPY(updated, decimal, length + 1);
				stored->bv_val = updated;
				stored->bv_len = length;
			}
			OPENSSL_free(decimal);
			if ( !updated ) goto done;
		}
		rc = LDAP_SUCCESS;
	done:
		BN_free(value);
		BN_free(increment);
		if ( rc != LDAP_SUCCESS ) *text = error;
		return rc;` + modsSource.slice(integerEnd);
writeFileSync(modsPath, '/* SPH modified 2026-11-22. RFC 4525 arithmetic on LDAP INTEGER values. */\n' + modsSource);

// Server-side sorting reads entry attributes before result serialization. Apply
// the same native and SPH value ACLs before values enter the sort tree.
const sortPath='/sources/openldap-2.6.16/servers/slapd/overlays/sssvlv.c';
const sortOriginal=readFileSync(sortPath);
if(createHash('sha256').update(sortOriginal).digest('hex')!=='9aa9dd15d71dd2a668193ee85acc89a73fdcf0f72cb43d66977b76b4479c5248')throw new Error('Unreviewed OpenLDAP server-sort source');
let sortSource=sortOriginal.toString('utf8');
const sortStart='static struct berval* select_value(';
const sortEnd='static int node_cmp(';
if(sortSource.split(sortStart).length!==2 || sortSource.split(sortEnd).length!==2)throw new Error('OpenLDAP sort selector boundary differs');
const selector=`static struct berval* select_value(
    Operation *op, Entry *entry, Attribute *attribute, sort_key *key)
{
    struct berval *selected = NULL;
    MatchingRule *rule = key->sk_ordering;
    unsigned index;
    int comparison;
    for (index = 0; index < attribute->a_numvals; index++) {
        struct berval *candidate = &attribute->a_nvals[index];
        if (!access_allowed(op, entry, key->sk_ad, candidate, ACL_READ, NULL)) continue;
        if (!selected) {
            selected = candidate;
            continue;
        }
        rule->smr_match(&comparison, 0, rule->smr_syntax, rule, selected, candidate);
        if (comparison > 0) selected = candidate;
    }
    return selected;
}

`;
sortSource=sortSource.slice(0,sortSource.indexOf(sortStart))+selector+sortSource.slice(sortSource.indexOf(sortEnd));
const sortBefore=`\t\t\tif ( a ) {
\t\t\t\tif ( a->a_numvals > 1 ) {
\t\t\t\t\tbv = select_value( a, &sc->sc_keys[i] );
\t\t\t\t} else {
\t\t\t\t\tbv = a->a_nvals;
\t\t\t\t}
\t\t\t\tsn->sn_vals[i] = *bv;`;
const sortAfter=`\t\t\tbv = a ? select_value(op, rs->sr_entry, a, &sc->sc_keys[i]) : NULL;
\t\t\tif ( bv ) {
\t\t\t\tsn->sn_vals[i] = *bv;`;
if(sortSource.split(sortBefore).length!==2)throw new Error('OpenLDAP sort value boundary differs');
sortSource=sortSource.replace(sortBefore,sortAfter);
const sortPolicyEdits = [
    ['TAvlnode *so_tree;', 'TAvlnode *so_tree;\n\tvoid *so_sph_policy;\n\tint so_sph_abandoned;\n\tchar *so_sph_query;'],
    // RFC 2696 continuation uses the cookie from the latest response on the
    // same connection and identity. A size-zero request closes the set.
    ['\tldap_pvt_thread_mutex_lock( &sort_conns_mutex );\n\t/* Is there already a sort running on this conn? */', `\tif (ps && ps->ps_cookieval.bv_len) {
\t\tPagedResultsCookie requested;
\t\tif (ps->ps_cookieval.bv_len != sizeof(requested)) {
\t\t\trs->sr_text = "paged results cookie is invalid";
\t\t\trs->sr_err = LDAP_PROTOCOL_ERROR;
\t\t\tgoto leave;
\t\t}
\t\tAC_MEMCPY(&requested, ps->ps_cookieval.bv_val, sizeof(requested));
\t\tif (!requested || requested != ps->ps_cookie) {
\t\t\trs->sr_text = "paged results cookie is invalid or old";
\t\t\trs->sr_err = LDAP_UNWILLING_TO_PERFORM;
\t\t\tgoto leave;
\t\t}
\t}
\tldap_pvt_thread_mutex_lock( &sort_conns_mutex );
\t/* Is there already a sort running on this conn? */`],
    ['\t\t\t\t    so->so_nentries = 0;\n\t\t\t\t    rs->sr_err = LDAP_SUCCESS;\n\t\t\t    }',
        '\t\t\t\t    so->so_nentries = 0;\n\t\t\t\t    rs->sr_err = LDAP_SUCCESS;\n\t\t\t\t    so->so_sph_abandoned = 1;\n\t\t\t    }'],
    // RFC 2891 section 2: a critical sort that cannot be performed returns
    // unavailableCriticalExtension with the reason; a noncritical one returns
    // unsorted results and reports the reason in SearchResultDone.
    ['\tint sc_nkeys;\n\tsort_key sc_keys[1];\n} sort_ctrl;', '\tint sc_nkeys;\n\tint sc_sph_reason;\n\tsort_key sc_keys[1];\n} sort_ctrl;'],
    ['\tsc->sc_nkeys = i;\n\top->o_controls[sss_cid] = sc;', '\tsc->sc_nkeys = i;\n\tsc->sc_sph_reason = 0;\n\top->o_controls[sss_cid] = sc;'],
    // Omit the control for an empty standalone result. Preserve the sort
    // status on paged and VLV results, which carry additional controls.
    ['\trc = pack_sss_response_control( op, rs, ctrls );\n\tif ( rc == LDAP_SUCCESS ) {',
        '\tif ( (rs->sr_nentries || so->so_paged > SLAP_CONTROL_IGNORED ||\n' +
        '\t\tso->so_vlv > SLAP_CONTROL_IGNORED) &&\n' +
        '\t\tpack_sss_response_control( op, rs, ctrls ) == LDAP_SUCCESS ) {'],
    ['\tsc = op->o_controls[sss_cid];\n\tif ( sc->sc_nkeys > si->svi_max_keys ) {', `\tsc = op->o_controls[sss_cid];
\tif (sc->sc_sph_reason) {
\t\tLDAPControl *ctrls[2] = { NULL, NULL };
\t\trs->sr_err = sc->sc_sph_reason;
\t\tif (pack_sss_response_control(op, rs, ctrls) == sc->sc_sph_reason)
\t\t\tslap_add_ctrls(op, rs, ctrls);
\t\trs->sr_err = LDAP_UNAVAILABLE_CRITICAL_EXTENSION;
\t\trs->sr_text = "The requested sort cannot be performed";
\t\tsend_ldap_result(op, rs);
\t\treturn rs->sr_err;
\t}
\tif ( sc->sc_nkeys > si->svi_max_keys ) {`],
    ['static int sss_parseCtrl(\n', `typedef struct sph_sort_reason {
\tslap_callback cb;
\tint reason;
} sph_sort_reason;

static int sph_sort_reason_response(Operation *op, SlapReply *rs)
{
\tsph_sort_reason *pending = op->o_callback->sc_private;
\tif (rs->sr_type == REP_RESULT && rs->sr_err == LDAP_SUCCESS) {
\t\tLDAPControl *ctrls[2] = { NULL, NULL };
\t\trs->sr_err = pending->reason;
\t\tif (pack_sss_response_control(op, rs, ctrls) == pending->reason)
\t\t\tslap_add_ctrls(op, rs, ctrls);
\t\trs->sr_err = LDAP_SUCCESS;
\t}
\treturn SLAP_CB_CONTINUE;
}

static int sph_sort_ignored(Operation *op)
{
\tslap_callback *cb;
\tfor (cb = op->o_callback; cb; cb = cb->sc_next)
\t\tif (cb->sc_response == sph_sort_reason_response) return 1;
\treturn 0;
}

static int sss_parseCtrl(
`],
    ['\tif ( op->o_ctrlflag[sss_cid] > SLAP_CONTROL_IGNORED ) {\n\t\trs->sr_text = "sorted results control specified multiple times";',
        '\t/* An ignored noncritical sort still counts toward duplicate detection. */\n\tif ( op->o_ctrlflag[sss_cid] > SLAP_CONTROL_IGNORED || sph_sort_ignored(op) ) {\n\t\trs->sr_text = "sorted results control specified multiple times";'],
    ['\t\ttag = ber_peek_tag( ber, &len );\n\t} while ( tag != LBER_DEFAULT );\n\n\treturn rs->sr_err;\n}', `\t\ttag = ber_peek_tag( ber, &len );
\t} while ( tag != LBER_DEFAULT );

\tif (rs->sr_err == LDAP_NO_SUCH_ATTRIBUTE || rs->sr_err == LDAP_INAPPROPRIATE_MATCHING) {
\t\tint reason = rs->sr_err;
\t\tif (ctrl->ldctl_iscritical) {
\t\t\t/* Control parsers cannot return unavailableCriticalExtension; the search hook does. */
\t\t\tsc->sc_sph_reason = reason;
\t\t\trs->sr_err = LDAP_SUCCESS;
\t\t\trs->sr_text = NULL;
\t\t} else {
\t\t\tsph_sort_reason *pending = op->o_tmpcalloc(1, sizeof(*pending), op->o_tmpmemctx);
\t\t\tpending->reason = reason;
\t\t\tpending->cb.sc_response = sph_sort_reason_response;
\t\t\tpending->cb.sc_private = pending;
\t\t\tpending->cb.sc_next = op->o_callback;
\t\t\top->o_callback = &pending->cb;
\t\t\top->o_ctrlflag[sss_cid] = SLAP_CONTROL_IGNORED;
\t\t\top->o_controls[sss_cid] = NULL;
\t\t\trs->sr_err = LDAP_SUCCESS;
\t\t\trs->sr_text = NULL;
\t\t}
\t}
\treturn rs->sr_err;
}`],
    ['\t\tif ( so ) {\n\t\t\tfree_sort_op( op->o_conn, so );', `\t\tif ( so ) {
\t\t\tif (so->so_sph_abandoned) {
\t\t\t\tLDAPControl *ctrls[2] = { NULL, NULL };
\t\t\t\t/* An empty cookie confirms the closed set and clears the connection cookie. */
\t\t\t\tif (pack_pagedresult_response_control(op, rs, so, ctrls) == LDAP_SUCCESS)
\t\t\t\t\tslap_add_ctrls(op, rs, ctrls);
\t\t\t}
\t\t\tfree_sort_op( op->o_conn, so );`],
    ['\tch_free( so );\n}', '\tsph_ldap_release_search_policy(so->so_sph_policy);\n\tch_free(so->so_sph_query);\n\tch_free( so );\n}'],
    ['\t\tso->so_tree = NULL;\n\t\tso->so_ctrl = sc;',
        '\t\tso->so_tree = NULL;\n\t\tso->so_sph_policy = sph_ldap_retain_search_policy(op);\n\t\tso->so_sph_query = vc ? sph_vlv_query(op, sc) : NULL;\n\t\tso->so_ctrl = sc;'],
    // draft-ietf-ldapext-ldapv3-vlv-09 sections 6.1 and 6.2: inner result codes,
    // and a contextID is valid only for the connection and query that received it.
    ['\t\t\tso2.so_vlv_rc = LDAP_VLV_SSS_MISSING;', '\t\t\tso2.so_vlv_rc = 60; /* sortControlMissing */'],
    ['\t\t\t\t\tso->so_vlv_rc = LDAP_VLV_RANGE_ERROR;', '\t\t\t\t\tso->so_vlv_rc = 61; /* offsetRangeError */'],
    ['\tif ( BER_BVISNULL( &vc->vc_value )) {\n\t\tif ( vc->vc_offset == vc->vc_count ) {',
        '\tif ( BER_BVISNULL( &vc->vc_value )) {\n\t\t/* The byOffset offset is INTEGER (1 .. maxInt) and contentCount (0 .. maxInt). */\n\t\tif ( vc->vc_offset < 1 || vc->vc_count < 0 )\n\t\t\tgoto range_err;\n\t\tif ( vc->vc_offset == vc->vc_count ) {'],
    ['static int sssvlv_op_search(\n', `static char *sph_vlv_query(Operation *op, sort_ctrl *sc)
{
\tber_len_t length = op->o_req_ndn.bv_len + op->ors_filterstr.bv_len + 32;
\tchar *query, *cursor;
\tint i;
\tfor (i = 0; i < sc->sc_nkeys; i++)
\t\tlength += sc->sc_keys[i].sk_ad->ad_cname.bv_len + sc->sc_keys[i].sk_ordering->smr_bvoid.bv_len + 8;
\tcursor = query = ch_malloc(length);
\tcursor += sprintf(cursor, "%d|", op->ors_scope);
\tcursor = lutil_strcopy(cursor, op->o_req_ndn.bv_val);
\t*cursor++ = '|';
\tcursor = lutil_strcopy(cursor, op->ors_filterstr.bv_val);
\tfor (i = 0; i < sc->sc_nkeys; i++) {
\t\t*cursor++ = '|';
\t\tcursor = lutil_strcopy(cursor, sc->sc_keys[i].sk_ad->ad_cname.bv_val);
\t\t*cursor++ = ' ';
\t\tcursor = lutil_strcopy(cursor, sc->sc_keys[i].sk_ordering->smr_bvoid.bv_val);
\t\t*cursor++ = sc->sc_keys[i].sk_direction < 0 ? '-' : '+';
\t}
\t*cursor = 0;
\treturn query;
}

static int sssvlv_op_search(
`],
    ['\tsess_id = find_session_by_context( si->svi_max_percon, op->o_conn->c_conn_idx, vc ? vc->vc_context : NO_VC_CONTEXT, ps ? ps->ps_cookie : NO_PS_COOKIE );\n',
        `\tsess_id = find_session_by_context( si->svi_max_percon, op->o_conn->c_conn_idx, vc ? vc->vc_context : NO_VC_CONTEXT, ps ? ps->ps_cookie : NO_PS_COOKIE );
\tif ( vc && vc->vc_context ) {
\t\tsort_op *known = sess_id >= 0 ? sort_conns[op->o_conn->c_conn_idx][sess_id] : NULL;
\t\tchar *query = known ? sph_vlv_query(op, sc) : NULL;
\t\tint valid = known && known->so_vcontext == vc->vc_context && known->so_sph_query &&
\t\t\tquery && !strcmp(known->so_sph_query, query);
\t\tch_free(query);
\t\tif ( !valid ) {
\t\t\tldap_pvt_thread_mutex_unlock( &sort_conns_mutex );
\t\t\trs->sr_text = "The VLV context is not valid for this search";
\t\t\trs->sr_err = LDAP_PROTOCOL_ERROR;
\t\t\tgoto leave;
\t\t}
\t}
`],
    ['\t\t} else if ( resume && ps && ps->ps_cookie ) {\n\t\t\tso->so_ctrl = sc;',
        '\t\t} else if ( resume && ps && ps->ps_cookie ) {\n\t\t\tso->so_ctrl = sc;\n\t\t\tso->so_page_size = ps->ps_size;'],
    ['\tif ( ok ) {\n\t\t/* If we', `\tif (ok && sph_ldap_match_search_policy(op, so->so_sph_policy) != LDAP_SUCCESS) {
\t\tfree_sort_op(op->o_conn, so);
\t\trs->sr_err = LDAP_INSUFFICIENT_ACCESS;
\t\trs->sr_text = "Search authorization changed; restart the search";
\t\tsend_ldap_result(op, rs);
\t\treturn rs->sr_err;
\t}
\tif ( ok ) {
\t\t/* If we`]
];
for (const [before, after] of sortPolicyEdits) {
    if (sortSource.split(before).length !== 2) throw new Error('OpenLDAP cached sort policy boundary differs');
    sortSource = sortSource.replace(before, after);
}
writeFileSync(sortPath,'/* SPH modified 2026-11-21 and 2026-11-22. Sort keys and cached contexts observe current SPH authorization; paged cookies are validated and closed; RFC 2891 sort responses follow the outcome. */\n'+sortSource);

// A critical read-control failure aborts the backend update. Preserve that
// failure in the LDAP result as well as the helper's return value.
const resultPath='/sources/openldap-2.6.16/servers/slapd/result.c';
const resultOriginal=readFileSync(resultPath);
if(createHash('sha256').update(resultOriginal).digest('hex')!=='7f29227fd069166317859043fdb8b5f901d5d60ecc8f94ea525aa67a6c55261b')throw new Error('Unreviewed OpenLDAP read-control source');
let resultSource=resultOriginal.toString('utf8');
const readResultEdits=[
    ['rc = slap_send_search_entry( &myop, rs );\n\tif( rc ) return rc;',
        'rc = slap_send_search_entry( &myop, rs );\n\tif( rc ) { rs->sr_err = rc; return rc; }'],
    ['if( rc == -1 ) return LDAP_OTHER;\n\n\tc.ldctl_oid = oid->bv_val;',
        'if( rc == -1 ) { rs->sr_err = LDAP_OTHER; return LDAP_OTHER; }\n\n\tc.ldctl_oid = oid->bv_val;'],
    // RFC 3876 section 2: a readable user attribute whose values are all
    // excluded by the ValuesReturnFilter is returned with an empty value set.
    ['\t\t\tint first = 1;\n', '\t\t\tint first = 1, sph_readable = 0;\n'],
    ['\t\t\t\tif ( op->o_vrFilter && e_flags[j][i] == 0 ){\n\t\t\t\t\tcontinue;\n\t\t\t\t}\n\n\t\t\t\tif ( first ) {',
        '\t\t\t\tsph_readable = 1;\n\t\t\t\tif ( op->o_vrFilter && e_flags[j][i] == 0 ){\n\t\t\t\t\tcontinue;\n\t\t\t\t}\n\n\t\t\t\tif ( first ) {'],
    ['\t\t\t}\n\t\t}\n\n\t\tif ( finish && ( rc = ber_printf( ber, /*{[*/ "]N}" )) == -1 ) {', `\t\t\t}
\t\t\tif ( op->o_vrFilter && first && sph_readable ) {
\t\t\t\tif (( rc = ber_printf( ber, "{O[" /*]}*/ , &desc->ad_cname )) == -1 ) {
\t\t\t\t\tif ( op->o_res_ber == NULL ) ber_free_buf( ber );
\t\t\t\t\tset_ldap_error( rs, LDAP_OTHER, "encoding description error");
\t\t\t\t\trc = rs->sr_err;
\t\t\t\t\tgoto error_return;
\t\t\t\t}
\t\t\t\tfinish = 1;
\t\t\t}
\t\t}

\t\tif ( finish && ( rc = ber_printf( ber, /*{[*/ "]N}" )) == -1 ) {`]
];
for(const [before,after] of readResultEdits){
    if(resultSource.split(before).length!==2)throw new Error('OpenLDAP read-control result boundary differs');
    resultSource=resultSource.replace(before,after);
}
writeFileSync(resultPath,'/* SPH modified 2026-11-17 and 2026-11-22. Propagate critical read-control failure; return empty matched-value sets (RFC 3876). */\n'+resultSource);

// MDB's scope walk can emit a one-level child again through a dereferenced
// alias. Leave children of the original base in its existing scope.
const mdbSearchPath = '/sources/openldap-2.6.16/servers/slapd/back-mdb/search.c';
const mdbSearchOriginal = readFileSync(mdbSearchPath);
if (createHash('sha256').update(mdbSearchOriginal).digest('hex') !==
    'a9f11f82e041abc234abe2987ac784ba65f52d3a04118cccb606fc7784f1b85b') {
    throw new Error('Unreviewed OpenLDAP MDB search source');
}
let mdbSearchSource = mdbSearchOriginal.toString('utf8');
const aliasScope = '\t\t\t\tif (mdb_id2l_insert(isc->scopes, &mid) == 0) {';
const oneLevelAliasScope = `\t\t\t\tif (op->ors_scope == LDAP_SCOPE_ONELEVEL) {
\t\t\t\t\tID target[3] = { 1, a->e_id, 0 };
\t\t\t\t\tID direct_child[3];

\t\t\t\t\tif (mdb_idscope(op, isc->mt, e_id, target, direct_child) == MDB_SUCCESS &&
\t\t\t\t\t\t!MDB_IDL_IS_ZERO(direct_child))
\t\t\t\t\t\tgoto skip;
\t\t\t\t}`;
if (mdbSearchSource.split(aliasScope).length !== 2) throw new Error('OpenLDAP MDB alias scope boundary differs');
mdbSearchSource = mdbSearchSource.replace(aliasScope, oneLevelAliasScope + '\n' + aliasScope);
// A size-zero paged request closes the result set with an empty cookie and
// invalidates the cookie stored for this connection.
const pagedAbandon = '\t\t\trs->sr_text = "search abandoned by pagedResult size=0";\n\t\t\tsend_ldap_result( op, rs );';
if (mdbSearchSource.split(pagedAbandon).length !== 2) throw new Error('OpenLDAP MDB paged abandon boundary differs');
mdbSearchSource = mdbSearchSource.replace(pagedAbandon,
    '\t\t\trs->sr_text = "search abandoned by pagedResult size=0";\n\t\t\tsend_paged_response( op, rs, NULL, 0 );');
// RFC 4511 section 4.1.10 and RFC 3296 section 5.3: when the base was found
// through an alias, the referral names the dereferenced entry, not the alias.
const baseReferral = '\t\t\trs->sr_ref = referral_rewrite( erefs, &matched_dn,\n\t\t\t\t&op->o_req_dn, op->oq_search.rs_scope );\n\t\t\tber_bvarray_free( erefs );\n\n\t\t\tif ( !rs->sr_ref ) {\n\t\t\t\trs->sr_text = "bad_referral object";';
if (mdbSearchSource.split(baseReferral).length !== 2) throw new Error('OpenLDAP MDB base referral boundary differs');
mdbSearchSource = mdbSearchSource.replace(baseReferral, baseReferral.replace('&op->o_req_dn, op->oq_search.rs_scope', '&matched_dn, op->oq_search.rs_scope'));
writeFileSync(mdbSearchPath,
    '/* SPH modified 2026-11-21. Deduplicate one-level alias children and close abandoned paged results. */\n' + mdbSearchSource);

const modelSchemaPath = '/sources/openldap-2.6.16/servers/slapd/schema_prep.c';
const modelSchemaEdits = [
    [modelSchemaPath, '7ef51e04ce5342da36e44ea71580d5191ae3eb1b5616ae9da90d1633f25bbe20',
        '/* user entry operational attributes */',
        `/* user entry operational attributes */
	{ "governingStructureRule", "( 2.5.21.10 NAME 'governingStructureRule' "
			"EQUALITY integerMatch "
			"SYNTAX 1.3.6.1.4.1.1466.115.121.1.27 "
			"SINGLE-VALUE NO-USER-MODIFICATION USAGE directoryOperation )",
		NULL, 0,
		NULL, NULL,
		NULL, NULL, NULL, NULL, NULL,
		offsetof(struct slap_internal_schema, si_ad_governingStructureRule) },`],
];
for (const [file, hash, before, after] of modelSchemaEdits) {
    const originalModel = readFileSync(file);
    if (createHash('sha256').update(originalModel).digest('hex') !== hash) throw new Error('Unreviewed OpenLDAP model schema source');
    const modelSource = originalModel.toString('utf8');
    if (modelSource.split(before).length !== 2) throw new Error('OpenLDAP model schema source boundary differs');
    writeFileSync(file, '/* SPH modified 2026-11-20. Recognize the RFC 4512 governingStructureRule attribute. */\n' +
        modelSource.replace(before, after));
}

const proxyControlPath = '/sources/openldap-2.6.16/servers/slapd/controls.c';
const originalProxyControl = readFileSync(proxyControlPath);
if (createHash('sha256').update(originalProxyControl).digest('hex') !== 'dac19d7202fd319e7d79487a0d3263e5f773750f1459457ae88f5179bb9e61d6') {
    throw new Error('Unreviewed OpenLDAP Proxy Authorization control source');
}
let proxyControlSource = originalProxyControl.toString('utf8');
for (const [previous, next] of [
    ['static char *proxy_authz_extops[] = {\n\tLDAP_EXOP_MODIFY_PASSWD,\n\tLDAP_EXOP_WHO_AM_I,',
        'static char *proxy_authz_extops[] = {\n\tLDAP_EXOP_MODIFY_PASSWD,\n\tLDAP_EXOP_WHO_AM_I,\n\tLDAP_EXOP_CANCEL,'],
    ['\treturn get_ctrls2( op, rs, sendres, LDAP_TAG_CONTROLS );', [
        '\tint result = get_ctrls2(op, rs, sendres, LDAP_TAG_CONTROLS);',
        '\tif ( result == LDAP_SUCCESS && op->o_conn ) {',
        '\t\tstruct berval identity = BER_BVC("");',
        '\t\tstruct berval owner = BER_BVNULL;',
        '\t\tif ( !BER_BVISEMPTY(&op->o_ndn) ) identity = op->o_ndn;',
        '\t\tif ( ber_dupbv(&owner, &identity) ) {',
        '\t\t\tldap_pvt_thread_mutex_lock(&op->o_conn->c_mutex);',
        '\t\t\tif ( BER_BVISNULL(&op->o_sph_cancel_owner) ) {',
        '\t\t\t\top->o_sph_cancel_owner = owner;',
        '\t\t\t\tBER_BVZERO(&owner);',
        '\t\t\t}',
        '\t\t\tldap_pvt_thread_mutex_unlock(&op->o_conn->c_mutex);',
        '\t\t\tber_memfree(owner.bv_val);',
        '\t\t}',
        '\t}',
        '\treturn result;'
    ].join('\n')],
    ['\t\tSLAP_CTRL_UPDATE|SLAP_CTRL_HIDE,\n\t\tNULL, NULL,\n\t\ttxn_spec_ctrl,',
        '\t\tSLAP_CTRL_UPDATE,\n\t\tNULL, NULL,\n\t\ttxn_spec_ctrl,'],
    ['static SLAP_CTRL_PARSE_FN parseProxyAuthz;', 'extern int sph_ldap_authorize_proxy(Operation *, struct berval *);\nstatic SLAP_CTRL_PARSE_FN parseProxyAuthz;'],
    ['rc = slap_sasl_authorized( op, &op->o_ndn, &dn );', 'rc = slap_sasl_authorized( op, &op->o_ndn, &dn );\n\tif (rc != LDAP_SUCCESS) rc = sph_ldap_authorize_proxy(op, &dn);']
]) {
    if (proxyControlSource.split(previous).length !== 2) throw new Error('OpenLDAP Proxy Authorization source boundary differs');
    proxyControlSource = proxyControlSource.replace(previous, next);
}
writeFileSync(proxyControlPath, '/* SPH modified 2026-11-20 and 2026-11-22. Scope controls and retain effective Cancel ownership. */\n' +
    proxyControlSource);
