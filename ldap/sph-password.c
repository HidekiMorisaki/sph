/* SPH RFC 3062 dispatch. Included by sph-gate.c. */
static void password_clear(void *buffer, size_t length)
{
    volatile unsigned char *bytes = buffer;
    while (length--) *bytes++ = 0;
}

static int password_length(const unsigned char *data, size_t end, size_t *offset, size_t *length)
{
    unsigned char first;
    size_t count, index, value = 0;
    if (*offset >= end) return 0;
    first = data[(*offset)++];
    if (!(first & 0x80)) { *length = first; return first <= end - *offset; }
    if (first == 0xff) return 0;
    count = first & 0x7f;
    if (!count || count > end - *offset) return 0;
    for (index = 0; index < count; index++) {
        if (value > SIZE_MAX / 256) return 0;
        value = value * 256 + data[(*offset)++];
    }
    if (value > end - *offset) return 0;
    *length = value;
    return 1;
}

static int password_values(struct berval *data, struct berval values[3], unsigned *fields)
{
    const unsigned char *bytes;
    size_t offset = 1, length;
    int previous = -1;
    *fields = 0;
    if (!data) return LDAP_SUCCESS;
    if (data->bv_len < 2 || data->bv_len > 16384 || (unsigned char)data->bv_val[0] != 0x30) return LDAP_PROTOCOL_ERROR;
    bytes = (const unsigned char *)data->bv_val;
    if (!password_length(bytes, data->bv_len, &offset, &length) || length != data->bv_len - offset || !length) return LDAP_PROTOCOL_ERROR;
    while (offset < data->bv_len) {
        int field = (int)bytes[offset++] - 0x80;
        if (field < 0 || field > 2 || field <= previous ||
            !password_length(bytes, data->bv_len, &offset, &length)) return LDAP_PROTOCOL_ERROR;
        if (length > 4096) return LDAP_ADMINLIMIT_EXCEEDED;
        values[field].bv_val = data->bv_val + offset;
        values[field].bv_len = length;
        offset += length;
        previous = field;
        *fields |= 1u << field;
    }
    return LDAP_SUCCESS;
}

static int password_subject(Operation *op, struct berval *dn, const char key[37])
{
    Operation lookup = *op;
    Entry *entry = NULL;
    char found[37];
    unsigned long version;
    int allowed;
    lookup.o_bd = select_backend(dn, 0);
    lookup.o_callback = NULL;
    lookup.o_is_auth_check = 1;
    LDAP_SLIST_INIT(&lookup.o_extra);
    if (!lookup.o_bd || be_entry_get_rw(&lookup, dn, NULL, directory_key, 0, &entry) != LDAP_SUCCESS || !entry) return 0;
    allowed = entry_credentials(entry, found, &version) && !strcmp(key, found);
    be_entry_release_r(&lookup, entry);
    return allowed;
}

static int password_uid(Operation *op, struct berval *identity)
{
    Operation lookup = *op;
    Entry *entry = NULL;
    AttributeDescription *uid = NULL;
    Attribute *attribute;
    struct berval normalized = BER_BVNULL;
    const char *text;
    unsigned index;
    int allowed = 0;
    if (slap_str2ad("uid", &uid, &text) != LDAP_SUCCESS ||
        asserted_value_validate_normalize(uid, uid->ad_type->sat_equality, SLAP_MR_EQUALITY, identity, &normalized, &text, NULL) != LDAP_SUCCESS) return 0;
    lookup.o_bd = select_backend(&op->o_ndn, 0);
    lookup.o_callback = NULL; lookup.o_is_auth_check = 1;
    LDAP_SLIST_INIT(&lookup.o_extra);
    if (lookup.o_bd && be_entry_get_rw(&lookup, &op->o_ndn, NULL, uid, 0, &entry) == LDAP_SUCCESS && entry) {
        attribute = attr_find(entry->e_attrs, uid);
        if (attribute) for (index = 0; index < attribute->a_numvals; index++) {
            if (bvmatch(&attribute->a_nvals[index], &normalized)) { allowed = 1; break; }
        }
        be_entry_release_r(&lookup, entry);
    }
    ber_memfree(normalized.bv_val);
    return allowed;
}

static int password_target(Operation *op, struct berval *identity, const char key[37])
{
    char text[4097];
    struct berval input, normalized = BER_BVNULL;
    int allowed, dn_only = 0;
    if (!password_subject(op, &op->o_ndn, key)) return 0;
    if (!identity->bv_val) return 1;
    input = *identity;
    if (input.bv_len >= 2 && !memcmp(input.bv_val, "u:", 2)) { input.bv_val += 2; input.bv_len -= 2; return password_uid(op, &input); }
    if (input.bv_len >= 3 && !memcmp(input.bv_val, "dn:", 3)) { input.bv_val += 3; input.bv_len -= 3; dn_only = 1; }
    if (!input.bv_len || input.bv_len > sizeof(text) - 1 || memchr(input.bv_val, 0, input.bv_len)) return 0;
    memcpy(text, input.bv_val, input.bv_len); text[input.bv_len] = 0;
    input.bv_val = text;
    if (dnNormalize(0, NULL, NULL, &input, &normalized, NULL) != LDAP_SUCCESS) return dn_only ? 0 : password_uid(op, &input);
    allowed = password_subject(op, &normalized, key);
    ber_memfree(normalized.bv_val);
    return allowed || (!dn_only && password_uid(op, &input));
}

static int password_store(const char key[37], unsigned long version, struct berval *old, struct berval *next)
{
    const char *path = getenv("SPH_LDAP_PASSWORD_SOCKET");
    struct sockaddr_un address = {0};
    struct timeval timeout = {60, 0};
    struct timespec started;
    unsigned char *packet, result = 254;
    size_t size = 4 + 48 + (old->bv_val ? old->bv_len : 0) + next->bv_len, offset = 4, sent = 0;
    uint32_t word;
    int fd;
    if (!path || path[0] != '/' || strlen(path) >= sizeof(address.sun_path)) return LDAP_UNAVAILABLE;
    fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return LDAP_UNAVAILABLE;
    address.sun_family = AF_UNIX;
    memcpy(address.sun_path, path, strlen(path) + 1);
    if (setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout)) ||
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout)) ||
        connect(fd, (struct sockaddr *)&address, sizeof(address)) != 0) { close(fd); return LDAP_UNAVAILABLE; }
    packet = ber_memalloc(size);
    if (!packet) { close(fd); return LDAP_UNAVAILABLE; }
    word = htonl((uint32_t)(size - 4)); memcpy(packet, &word, 4);
    memcpy(packet + offset, key, 36); offset += 36;
    word = htonl((uint32_t)version); memcpy(packet + offset, &word, 4); offset += 4;
    word = htonl(old->bv_val ? (uint32_t)old->bv_len : UINT32_MAX); memcpy(packet + offset, &word, 4); offset += 4;
    if (old->bv_val) { memcpy(packet + offset, old->bv_val, old->bv_len); offset += old->bv_len; }
    word = htonl((uint32_t)next->bv_len); memcpy(packet + offset, &word, 4); offset += 4;
    memcpy(packet + offset, next->bv_val, next->bv_len);
    if (clock_gettime(CLOCK_MONOTONIC, &started) == 0) {
        while (sent < size) {
            ssize_t count = send(fd, packet + sent, size - sent, MSG_NOSIGNAL);
            if (count < 0 && errno == EINTR) continue;
            if (count <= 0) break;
            sent += (size_t)count;
        }
        if (sent == size && !receive_bytes(fd, &result, 1, &started, 60000)) result = 254;
    }
    password_clear(packet, size); ber_memfree(packet); close(fd);
    switch (result) {
    case LDAP_SUCCESS: case LDAP_CONSTRAINT_VIOLATION: case LDAP_INVALID_CREDENTIALS:
    case LDAP_INSUFFICIENT_ACCESS: case LDAP_BUSY: case LDAP_UNAVAILABLE: case LDAP_UNWILLING_TO_PERFORM:
        return result;
    default: return 254;
    }
}

static void remove_capability(Entry *entry, AttributeDescription *description, const char *identifier)
{
    struct berval oid = {strlen(identifier), (char *)identifier};
    Attribute *attribute = attr_find(entry->e_attrs, description);
    unsigned index, shift;
    if (!attribute) return;
    for (index = 0; index < attribute->a_numvals; index++) {
        if (!bvmatch(&attribute->a_vals[index], &oid)) continue;
        ber_memfree(attribute->a_vals[index].bv_val);
        if (attribute->a_nvals != attribute->a_vals) ber_memfree(attribute->a_nvals[index].bv_val);
        for (shift = index; shift < attribute->a_numvals; shift++) {
            attribute->a_vals[shift] = attribute->a_vals[shift + 1];
            if (attribute->a_nvals != attribute->a_vals) attribute->a_nvals[shift] = attribute->a_nvals[shift + 1];
        }
        attribute->a_numvals--;
        break;
    }
}

static void directory_capabilities(Operation *op, SlapReply *reply)
{
    const char *path = getenv("SPH_LDAP_PASSWORD_SOCKET");
    /* The shared credential provider owns password policy. This runtime leaves
     * OpenLDAP's optional ppolicy backend unconfigured. Static registration of
     * its draft controls alone does not make them available to these clients. */
    const char *unconfigured[] = {LDAP_CONTROL_PASSWORDPOLICYREQUEST, LDAP_CONTROL_X_ACCOUNT_USABILITY,
        LDAP_CONTROL_X_PASSWORD_EXPIRED, LDAP_CONTROL_X_PASSWORD_EXPIRING};
    unsigned index;
    if (reply->sr_type != REP_SEARCH || op->ors_scope != LDAP_SCOPE_BASE || !BER_BVISEMPTY(&op->o_req_ndn)) return;
    rs_entry2modifiable(op, reply, (slap_overinst *)op->o_bd->bd_info);
    for (index = 0; index < sizeof(unconfigured) / sizeof(unconfigured[0]); index++)
        remove_capability(reply->sr_entry, slap_schema.si_ad_supportedControl, unconfigured[index]);
    if (!transaction_provisioner(op)) {
        remove_capability(reply->sr_entry, slap_schema.si_ad_supportedControl, LDAP_CONTROL_TXN_SPEC);
        remove_capability(reply->sr_entry, slap_schema.si_ad_supportedExtension, LDAP_EXOP_TXN_START);
        remove_capability(reply->sr_entry, slap_schema.si_ad_supportedExtension, LDAP_EXOP_TXN_END);
    }
    if (!(path && path[0] == '/' && op->o_conn && op->o_conn->c_tls_ssf >= 128))
        remove_capability(reply->sr_entry, slap_schema.si_ad_supportedExtension, LDAP_EXOP_MODIFY_PASSWD);
}

static int password_operation(Operation *op, SlapReply *reply)
{
    struct berval values[3] = {BER_BVNULL, BER_BVNULL, BER_BVNULL};
    char key[37];
    unsigned long version = 0;
    unsigned count, fields;
    int result;
    if (!op->o_conn || BER_BVISEMPTY(&op->o_ndn)) result = LDAP_STRONG_AUTH_REQUIRED;
    else if (op->o_conn->c_tls_ssf < 128) result = LDAP_CONFIDENTIALITY_REQUIRED;
    else {
        result = password_values(op->ore_reqdata, values, &fields);
        if (result == LDAP_SUCCESS) {
            ldap_pvt_thread_mutex_lock(&op->o_conn->c_sph_mutex);
            count = op->o_conn->c_sph_subject_count;
            if (count == 1) {
                memcpy(key, op->o_conn->c_sph_subject_keys[0], 37);
                version = op->o_conn->c_sph_versions[0];
            }
            ldap_pvt_thread_mutex_unlock(&op->o_conn->c_sph_mutex);
            if (count != 1 || !password_target(op, &values[0], key)) result = LDAP_INSUFFICIENT_ACCESS;
            else if (!(fields & 4)) result = LDAP_UNWILLING_TO_PERFORM;
            else if (!values[2].bv_len || memchr(values[2].bv_val, 0, values[2].bv_len)) result = LDAP_CONSTRAINT_VIOLATION;
            else if ((fields & 2) && (!values[1].bv_len || memchr(values[1].bv_val, 0, values[1].bv_len))) result = LDAP_INVALID_CREDENTIALS;
            else result = password_store(key, version, &values[1], &values[2]);
        }
    }
    if (result == 254) {
        /* An interrupted write may already be committed. Do not send a failed
         * operation result claiming that the password remained unchanged. */
        reply->sr_err = LDAP_UNAVAILABLE;
        reply->sr_text = "The password operation outcome is unavailable.";
        send_ldap_disconnect(op, reply);
        return SLAPD_DISCONNECT;
    }
    reply->sr_err = result;
    reply->sr_text = result == LDAP_SUCCESS ? NULL : "The password operation could not be completed.";
    send_ldap_extended(op, reply);
    return result;
}
