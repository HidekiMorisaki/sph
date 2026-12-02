/* SPH SASL PLAIN integration, 2026-11-16.
 * Check against the same backend Bind path as Simple Bind. No plaintext
 * credential is returned through auxprop or persisted for SASL PLAIN.
 */
static int
sph_sasl_checkpass(sasl_conn_t *sconn, void *context,
    const char *user, const char *password, unsigned password_len,
    struct propctx *propctx)
{
    Connection *conn = context;
    struct propval values[SLAP_SASL_PROP_COUNT];
    Operation op;
    SlapReply reply = { REP_RESULT };
    slap_callback callback = { NULL, slap_null_cb, NULL, NULL };
    ber_len_t length;
    int result;

    (void) user;
    (void) propctx;
    if (!conn || !conn->c_sasl_bindop || conn->c_tls_ssf < 128 ||
        !password || password_len == 0 || password_len > 4096)
        return SASL_BADAUTH;

    if (prop_getnames(sasl_auxprop_getctx(sconn), slap_propnames, values) < 0 ||
        !values[SLAP_SASL_PROP_AUTHCLEN].values ||
        !values[SLAP_SASL_PROP_AUTHCLEN].values[0] ||
        !values[SLAP_SASL_PROP_AUTHC].values ||
        !values[SLAP_SASL_PROP_AUTHC].values[0])
        return SASL_BADAUTH;
    AC_MEMCPY(&length, values[SLAP_SASL_PROP_AUTHCLEN].values[0], sizeof(length));
    if (!length || !values[SLAP_SASL_PROP_AUTHC].values[0])
        return SASL_BADAUTH;

    op = *conn->c_sasl_bindop;
    LDAP_SLIST_INIT(&op.o_extra);
    op.o_callback = &callback;
    BER_BVZERO(&op.o_dn);
    BER_BVZERO(&op.o_ndn);
    op.o_req_dn.bv_val = (char *) values[SLAP_SASL_PROP_AUTHC].values[0];
    op.o_req_dn.bv_len = length;
    op.o_req_ndn = op.o_req_dn;
    op.o_bd = select_backend(&op.o_req_ndn, 0);
    if (!op.o_bd || !op.o_bd->be_bind)
        return SASL_BADAUTH;
    op.orb_method = LDAP_AUTH_SIMPLE;
    op.orb_cred.bv_val = (char *) password;
    op.orb_cred.bv_len = password_len;
    BER_BVZERO(&op.orb_edn);
    if (sph_ldap_authorize(&op, &op.o_req_ndn, "bind") != LDAP_SUCCESS)
        return SASL_BADAUTH;
    result = op.o_bd->be_bind(&op, &reply);
    if (!BER_BVISNULL(&op.orb_edn)) ber_memfree(op.orb_edn.bv_val);
    return result == LDAP_SUCCESS && reply.sr_err == LDAP_SUCCESS
        ? SASL_OK : SASL_BADAUTH;
}
