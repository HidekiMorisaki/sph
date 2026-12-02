/* SPH LDAP authorization overlay, Linux Docker runtime.
 * The private bridge signs REST requests and verifies signed responses. Only
 * stable directory keys and operation metadata cross the Unix socket.
 */
#include "portable.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <errno.h>
#include <limits.h>
#include <unistd.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <sys/un.h>
#include <arpa/inet.h>
#include <time.h>
#include <sodium.h>
#include "slap.h"
#include "slap-config.h"

extern void sph_ldap_set_proxy_authorizer(int (*authorizer)(Operation *, struct berval *));

static slap_overinst sph_gate;
static AttributeDescription *directory_key;
static AttributeDescription *credential_version;
static AttributeDescription *private_attributes[8];
typedef struct {
    unsigned char *packet;
    size_t length;
    struct berval base, directory_base;
    unsigned set_count, counts[2];
    AttributeDescription *attributes[2][128];
    char key[37];
    unsigned long version;
} GatePolicy;
typedef struct {
    OpExtra extra;
    char effective_key[37];
    unsigned long effective_version;
    int denied;
    int private_access;
    int anonymous_metadata;
    unsigned policy_count;
    GatePolicy policies[3];
} GateSearchState;

static GateSearchState *search_state(Operation *op)
{
    OpExtra *extra;
    if (op->o_sph_sync_context) return op->o_sph_sync_context;
    LDAP_SLIST_FOREACH(extra, &op->o_extra, oe_next) {
        if (extra->oe_key == &sph_gate) return (GateSearchState *)extra;
    }
    return NULL;
}
typedef struct {
    OpExtra extra;
    char subject_key[37];
    char target_key[37];
    unsigned long version;
} GateProxyGrant;
static char proxy_grant_key;

static int authorize_dn(Operation *op, struct berval *dn, const char *operation);
static int authorize_proxy(Operation *op, struct berval *target);
static int capture_credentials(Operation *op, Entry *entry);
static int authorize_access(Operation *op, Entry *entry, AttributeDescription *attribute, slap_access_t access);
static void *retain_sync_policy(Operation *op);
static void release_sync_policy(void *context);
static int check_sync_policy(Operation *op);
static int match_search_policy(Operation *op, void *context);

static int gate_open(BackendDB *backend, ConfigReply *reply)
{
    const char *socket_path = getenv("SPH_LDAP_GATE_SOCKET");
    (void)backend; (void)reply;
    if (!socket_path || socket_path[0] != '/') return 1;
    sph_ldap_set_authorizer(authorize_dn, capture_credentials);
    sph_ldap_set_proxy_authorizer(authorize_proxy);
    sph_ldap_set_access_authorizer(authorize_access);
    sph_ldap_set_sync_policy(retain_sync_policy, release_sync_policy, check_sync_policy, match_search_policy);
    return 0;
}

static int uuid_key(struct berval *value)
{
    unsigned i;
    if (value->bv_len != 36) return 0;
    for (i = 0; i < 36; i++) {
        char c = value->bv_val[i];
        if (i == 8 || i == 13 || i == 18 || i == 23) { if (c != '-') return 0; }
        else if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return 0;
    }
    return 1;
}

static int receive_bytes(int fd, void *buffer, size_t length, struct timespec *started, long timeout_ms)
{
    size_t received = 0;
    while (received < length) {
        struct timespec now;
        struct pollfd polling = {fd, POLLIN, 0};
        long remaining;
        ssize_t count;
        if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) return 0;
        remaining = timeout_ms - (now.tv_sec - started->tv_sec) * 1000 - (now.tv_nsec - started->tv_nsec) / 1000000;
        if (remaining <= 0) return 0;
        if (poll(&polling, 1, (int)remaining) < 1) { if (errno == EINTR) continue; return 0; }
        count = recv(fd, (unsigned char *)buffer + received, length - received, MSG_DONTWAIT);
        if (count < 0 && (errno == EINTR || errno == EAGAIN)) continue;
        if (count <= 0) return 0;
        received += (size_t)count;
    }
    return 1;
}

static int socket_request(const char *body, size_t length, GatePolicy *policy, void *context)
{
    struct sockaddr_un address = {0};
    struct timeval timeout = {3, 0};
    unsigned char packet[1024], result = 0;
    uint32_t size = htonl((uint32_t)length);
    struct timespec started;
    const char *path = getenv("SPH_LDAP_GATE_SOCKET");
    size_t sent = 0;
    int fd, allowed = 0;
    if (!path || path[0] != '/' || strlen(path) >= sizeof(address.sun_path) || length > sizeof(packet) - 4) return 0;
    address.sun_family = AF_UNIX;
    memcpy(address.sun_path, path, strlen(path) + 1);
    memcpy(packet, &size, 4);
    memcpy(packet + 4, body, length);
    fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return 0;
    if (clock_gettime(CLOCK_MONOTONIC, &started) != 0) goto done;
    if (setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout)) != 0 ||
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout)) != 0) goto done;
    if (connect(fd, (struct sockaddr *)&address, sizeof(address)) != 0) goto done;
    while (sent < length + 4) {
        ssize_t count = send(fd, packet + sent, length + 4 - sent, MSG_NOSIGNAL);
        if (count <= 0) goto done;
        sent += (size_t)count;
    }
    allowed = receive_bytes(fd, &result, 1, &started, 3000) && result == 1;
    if (allowed && policy) {
        allowed = 0;
        if (!receive_bytes(fd, &size, 4, &started, 3000)) goto done;
        policy->length = ntohl(size);
        if (!policy->length || policy->length > 8192) goto done;
        policy->packet = ber_memalloc_x(policy->length, context);
        if (!policy->packet) goto done;
        allowed = receive_bytes(fd, policy->packet, policy->length, &started, 3000);
    }
done:
    close(fd);
    return allowed;
}

static int socket_authorization(const char *body, size_t length)
{
    return socket_request(body, length, NULL, NULL);
}

static int internal_listener(Operation *op)
{
    const char *listener = getenv("SPH_LDAP_CREDENTIAL_LISTENER");
    return op->o_conn && op->o_conn->c_listener && listener &&
        strcmp(op->o_conn->c_listener->sl_url.bv_val, listener) == 0;
}

static int private_provisioner(Operation *op, struct berval *dn, BackendDB *backend)
{
    struct berval external = BER_BVC("EXTERNAL");
    int method;
    struct berval mechanism;
    if (!internal_listener(op) || !be_isroot_dn(backend, dn)) return 0;
    if (op->o_tag == LDAP_REQ_BIND) {
        method = op->orb_method;
        mechanism = op->orb_mech;
    } else {
        method = op->o_conn->c_authtype;
        mechanism = op->o_conn->c_authmech;
    }
    return method == LDAP_AUTH_SASL && bvmatch(&mechanism, &external) &&
        (op->o_conn->c_tls_ssf >= 128 || strncmp(op->o_conn->c_listener->sl_url.bv_val, "ldapi://", 8) == 0);
}

static int transaction_provisioner(Operation *op)
{
    BackendDB *backend;
    if (BER_BVISEMPTY(&op->o_ndn)) return 0;
    backend = select_backend(&op->o_ndn, 0);
    return backend && private_provisioner(op, &op->o_ndn, backend);
}

static int entry_credentials(Entry *entry, char key[37], unsigned long *version)
{
    Attribute *attribute, *version_attribute;
    char version_text[12], *end;
    int result;
    attribute = attr_find(entry->e_attrs, directory_key);
    version_attribute = attr_find(entry->e_attrs, credential_version);
    result = attribute && attribute->a_numvals == 1 && uuid_key(&attribute->a_vals[0]);
    if (!version_attribute || version_attribute->a_numvals != 1 ||
        version_attribute->a_vals[0].bv_len < 1 || version_attribute->a_vals[0].bv_len > 10) result = 0;
    if (result) {
        memcpy(version_text, version_attribute->a_vals[0].bv_val, version_attribute->a_vals[0].bv_len);
        version_text[version_attribute->a_vals[0].bv_len] = 0;
        errno = 0;
        *version = strtoul(version_text, &end, 10);
        if (errno || *end || *version == 0 || *version > INT_MAX) result = 0;
    }
    if (result) { memcpy(key, attribute->a_vals[0].bv_val, 36); key[36] = 0; }
    return result;
}

static int remember_credentials(Connection *connection, const char key[37], unsigned long version)
{
    unsigned index;
    int result = LDAP_INSUFFICIENT_ACCESS;
    ldap_pvt_thread_mutex_lock(&connection->c_sph_mutex);
    for (index = 0; index < connection->c_sph_subject_count; index++) {
        if (strcmp(connection->c_sph_subject_keys[index], key) == 0) {
            result = connection->c_sph_versions[index] == version ? LDAP_SUCCESS : LDAP_INSUFFICIENT_ACCESS;
            goto done;
        }
    }
    if (index < 2) {
        memcpy(connection->c_sph_subject_keys[index], key, 37);
        connection->c_sph_versions[index] = version;
        connection->c_sph_subject_count++;
        result = LDAP_SUCCESS;
    }
done:
    ldap_pvt_thread_mutex_unlock(&connection->c_sph_mutex);
    return result;
}

static int capture_credentials(Operation *op, Entry *entry)
{
    char key[37];
    unsigned long version;
    if (!op->o_conn || !entry_credentials(entry, key, &version)) return LDAP_INSUFFICIENT_ACCESS;
    return remember_credentials(op->o_conn, key, version);
}

static int authorize_key(Operation *op, const char key[37], unsigned long version, const char *operation)
{
    char body[256];
    int length;
    length = snprintf(body, sizeof(body), "{\"subjectKey\":\"%s\",\"credentialVersion\":%lu,\"operation\":\"%s\",\"purpose\":\"%s\"}",
        key, version, operation, internal_listener(op) ? "credential_store" : "application");
    if (length <= 0 || length >= (int)sizeof(body)) return LDAP_INSUFFICIENT_ACCESS;
    return socket_authorization(body, (size_t)length) ? LDAP_SUCCESS : LDAP_INSUFFICIENT_ACCESS;
}

static int dn_credentials(Operation *op, struct berval *dn, BackendDB *backend, char key[37], unsigned long *version)
{
    Operation lookup = *op;
    Entry *entry = NULL;
    int result;
    lookup.o_bd = backend;
    lookup.o_callback = NULL;
    LDAP_SLIST_INIT(&lookup.o_extra);
    if (!backend || be_entry_get_rw(&lookup, dn, NULL, directory_key, 0, &entry) != LDAP_SUCCESS || !entry) return 0;
    result = entry_credentials(entry, key, version);
    be_entry_release_r(&lookup, entry);
    return result;
}

static int current_proxy_grant(const GateProxyGrant *grant)
{
    char body[256];
    int length = snprintf(body, sizeof(body),
        "{\"subjectKey\":\"%s\",\"credentialVersion\":%lu,\"operation\":\"proxy\",\"purpose\":\"application\",\"targetKey\":\"%s\"}",
        grant->subject_key, grant->version, grant->target_key);
    return length > 0 && length < (int)sizeof(body) && socket_authorization(body, (size_t)length);
}

static int authorize_proxy(Operation *op, struct berval *target)
{
    struct berval whoami = BER_BVC(LDAP_EXOP_WHO_AM_I);
    struct berval cancel = BER_BVC(LDAP_EXOP_CANCEL);
    GateProxyGrant *saved;
    GateProxyGrant grant = {0};
    unsigned long target_version;
    unsigned count;
    if (!op->o_conn || op->o_conn->c_tls_ssf < 128 || internal_listener(op) || BER_BVISEMPTY(target) ||
        (op->o_tag != LDAP_REQ_SEARCH && op->o_tag != LDAP_REQ_COMPARE &&
            (op->o_tag != LDAP_REQ_EXTENDED ||
                (!bvmatch(&op->ore_reqoid, &whoami) && !bvmatch(&op->ore_reqoid, &cancel)))))
        return LDAP_INAPPROPRIATE_AUTH;

    ldap_pvt_thread_mutex_lock(&op->o_conn->c_sph_mutex);
    count = op->o_conn->c_sph_subject_count;
    if (count == 1) {
        memcpy(grant.subject_key, op->o_conn->c_sph_subject_keys[0], 37);
        grant.version = op->o_conn->c_sph_versions[0];
    }
    ldap_pvt_thread_mutex_unlock(&op->o_conn->c_sph_mutex);
    if (count != 1 || !dn_credentials(op, target, select_backend(target, 0), grant.target_key, &target_version) ||
        !current_proxy_grant(&grant)) return LDAP_INAPPROPRIATE_AUTH;

    saved = op->o_tmpalloc(sizeof(*saved), op->o_tmpmemctx);
    *saved = grant;
    saved->extra.oe_key = &proxy_grant_key;
    LDAP_SLIST_INSERT_HEAD(&op->o_extra, &saved->extra, oe_next);
    return LDAP_SUCCESS;
}

static int recheck_proxy_grant(Operation *op)
{
    OpExtra *item;
    LDAP_SLIST_FOREACH(item, &op->o_extra, oe_next) {
        GateProxyGrant *grant;
        GateSearchState *state;
        char effective_key[37];
        unsigned long version;
        if (item->oe_key != &proxy_grant_key) continue;
        grant = (GateProxyGrant *)item;
        state = search_state(op);
        if (state) {
            if (strcmp(state->effective_key, grant->target_key)) return 0;
        } else if (!dn_credentials(op, &op->o_ndn, select_backend(&op->o_ndn, 0), effective_key, &version) ||
            strcmp(effective_key, grant->target_key)) return 0;
        return current_proxy_grant(grant);
    }
    return 1;
}

static int authorize_dn(Operation *op, struct berval *dn, const char *operation)
{
    BackendDB *backend;
    char key[37];
    unsigned long version;
    if (!op->o_conn || !dn || BER_BVISEMPTY(dn)) return LDAP_INSUFFICIENT_ACCESS;
    backend = select_backend(dn, 0);
    if (!backend) return LDAP_INSUFFICIENT_ACCESS;
    if (private_provisioner(op, dn, backend)) return LDAP_SUCCESS;
    if (!dn_credentials(op, dn, backend, key, &version) || authorize_key(op, key, version, operation) != LDAP_SUCCESS)
        return LDAP_INSUFFICIENT_ACCESS;
    if (op->o_tag == LDAP_REQ_BIND) return remember_credentials(op->o_conn, key, version);
    if (op->o_tag == LDAP_REQ_SEARCH || op->o_tag == LDAP_REQ_COMPARE) {
        GateSearchState *state = search_state(op);
        if (state) { memcpy(state->effective_key, key, 37); state->effective_version = version; }
    }
    return LDAP_SUCCESS;
}

static int authorize_connection(Operation *op, const char *operation, int lookup_effective_dn)
{
    char keys[2][37];
    unsigned long versions[2];
    unsigned count, index;
    BackendDB *backend = select_backend(&op->o_ndn, 0);
    if (!op->o_conn) return LDAP_INSUFFICIENT_ACCESS;
    if (backend && private_provisioner(op, &op->o_ndn, backend)) return LDAP_SUCCESS;
    ldap_pvt_thread_mutex_lock(&op->o_conn->c_sph_mutex);
    count = op->o_conn->c_sph_subject_count;
    memcpy(keys, op->o_conn->c_sph_subject_keys, sizeof(keys));
    memcpy(versions, op->o_conn->c_sph_versions, sizeof(versions));
    ldap_pvt_thread_mutex_unlock(&op->o_conn->c_sph_mutex);
    if (count == 0 || count > 2) return LDAP_INSUFFICIENT_ACCESS;
    /* Include the original authentication identity after SASL/Proxy Authorization. */
    for (index = 0; index < count; index++) {
        if (authorize_key(op, keys[index], versions[index], operation) != LDAP_SUCCESS) return LDAP_INSUFFICIENT_ACCESS;
    }
    return lookup_effective_dn ? authorize_dn(op, &op->o_ndn, operation) : LDAP_SUCCESS;
}

#include "sph-access.c"
#include "sph-password.c"

static int gate_search_response(Operation *op, SlapReply *reply)
{
    GateSearchState *state;
    directory_capabilities(op, reply);
    if (op->o_is_auth_check) return SLAP_CB_CONTINUE;
    state = search_state(op);
    if (!state) return SLAP_CB_CONTINUE;
    if (reply->sr_type == REP_RESULT && state->denied) {
        reply->sr_err = LDAP_INSUFFICIENT_ACCESS;
        reply->sr_text = "Authorization is unavailable.";
        return SLAP_CB_CONTINUE;
    }
    if ((reply->sr_type == REP_SEARCH || reply->sr_type == REP_SEARCHREF || reply->sr_type == REP_INTERMEDIATE)
        && (state->denied || refresh_access_policy(op, state) != LDAP_SUCCESS)) {
        state->denied = 1;
        /* MDB stops streaming on BUSY. The final callback supplies the actual
         * authorization error, preserving the SearchResultDone response. */
        return LDAP_BUSY;
    }
    return SLAP_CB_CONTINUE;
}

static void sync_digest_field(crypto_hash_sha256_state *digest, const void *data, size_t length)
{
    crypto_hash_sha256_update(digest, (const unsigned char *)&length, sizeof(length));
    if (length) crypto_hash_sha256_update(digest, data, length);
}

static void bind_sync_checkpoint(Operation *op, const GateSearchState *state)
{
    if (op->o_tag != LDAP_REQ_SEARCH || op->o_sync <= SLAP_CONTROL_IGNORED) return;

    crypto_hash_sha256_state digest;
    const unsigned parameters[] = {op->o_authtype, op->o_tls_ssf, op->o_sasl_ssf, op->o_transport_ssf,
        op->ors_scope, op->ors_deref, op->ors_attrsonly, state->private_access, state->policy_count};
    unsigned index;
    AttributeName *attribute;
    LDAPControl **control;

    crypto_hash_sha256_init(&digest);
    sync_digest_field(&digest, parameters, sizeof(parameters));
    sync_digest_field(&digest, op->o_authmech.bv_val, op->o_authmech.bv_len);
    sync_digest_field(&digest, op->o_ndn.bv_val, op->o_ndn.bv_len);
    sync_digest_field(&digest, op->o_req_ndn.bv_val, op->o_req_ndn.bv_len);
    sync_digest_field(&digest, op->ors_filterstr.bv_val, op->ors_filterstr.bv_len);
    for (attribute = op->ors_attrs; attribute && attribute->an_name.bv_val; attribute++)
        sync_digest_field(&digest, attribute->an_name.bv_val, attribute->an_name.bv_len);
    sync_digest_field(&digest, NULL, 0);
    for (control = op->o_ctrls; control && *control; control++) {
        LDAPControl *item = *control;
        if (!strcmp(item->ldctl_oid, LDAP_CONTROL_SYNC)) continue;
        sync_digest_field(&digest, item->ldctl_oid, strlen(item->ldctl_oid));
        sync_digest_field(&digest, &item->ldctl_iscritical, sizeof(item->ldctl_iscritical));
        sync_digest_field(&digest, item->ldctl_value.bv_val, item->ldctl_value.bv_len);
    }
    sync_digest_field(&digest, NULL, 0);
    for (index = 0; index < state->policy_count; index++) {
        const GatePolicy *policy = &state->policies[index];
        sync_digest_field(&digest, policy->key, sizeof(policy->key));
        sync_digest_field(&digest, &policy->version, sizeof(policy->version));
        sync_digest_field(&digest, policy->packet, policy->length);
    }
    crypto_hash_sha256_final(&digest, op->o_sph_sync_digest);
    op->o_sph_sync_bound = 1;
}

static int gate_operation(Operation *op, SlapReply *reply)
{
    const char *operation = "unsupported";
    struct berval starttls = BER_BVC(LDAP_EXOP_START_TLS);
    struct berval whoami = BER_BVC(LDAP_EXOP_WHO_AM_I);
    struct berval cancel = BER_BVC(LDAP_EXOP_CANCEL);
    struct berval password_modify = BER_BVC(LDAP_EXOP_MODIFY_PASSWD);
    struct berval txn_start = BER_BVC(LDAP_EXOP_TXN_START);
    struct berval txn_end = BER_BVC(LDAP_EXOP_TXN_END);
    /* Native ACL/SASL lookups are internal operations, including ones performed
     * while connection setup owns c_mutex. Peer requests cannot set this flag. */
    if (op->o_is_auth_check) return SLAP_CB_CONTINUE;
    switch (op->o_tag) {
    case LDAP_REQ_BIND: return SLAP_CB_CONTINUE; /* Mandatory core hooks cover every Bind method. */
    case LDAP_REQ_UNBIND: return SLAP_CB_CONTINUE;
    case LDAP_REQ_SEARCH:
        if (BER_BVISEMPTY(&op->o_ndn) && BER_BVISEMPTY(&op->o_req_ndn) && op->ors_scope == LDAP_SCOPE_BASE)
            return SLAP_CB_CONTINUE;
        {
            GateSearchState *state = op->o_tmpcalloc(1, sizeof(*state), op->o_tmpmemctx);
            state->extra.oe_key = &sph_gate;
            LDAP_SLIST_INSERT_HEAD(&op->o_extra, &state->extra, oe_next);
        }
        operation = "search"; break;
    case LDAP_REQ_COMPARE:
        {
            GateSearchState *state = op->o_tmpcalloc(1, sizeof(*state), op->o_tmpmemctx);
            state->extra.oe_key = &sph_gate;
            LDAP_SLIST_INSERT_HEAD(&op->o_extra, &state->extra, oe_next);
        }
        operation = "compare"; break;
    case LDAP_REQ_ABANDON:
        /* slapd abandons outstanding operations itself before a Bind and when a
         * connection closes. Peer messages cannot use ID 0, so let it reach the
         * overlays that own those operations. */
        if (op->o_msgid == 0) return SLAP_CB_CONTINUE;
        operation = "abandon"; break;
    case LDAP_REQ_EXTENDED:
        if (bvmatch(&op->ore_reqoid, &starttls)) return SLAP_CB_CONTINUE;
        if (bvmatch(&op->ore_reqoid, &password_modify)) return password_operation(op, reply);
        if (bvmatch(&op->ore_reqoid, &txn_start) || bvmatch(&op->ore_reqoid, &txn_end)) {
            if (transaction_provisioner(op)) return SLAP_CB_CONTINUE;
            send_ldap_error(op, reply, LDAP_INSUFFICIENT_ACCESS, "Transactions require the private provisioner.");
            return LDAP_INSUFFICIENT_ACCESS;
        }
        if (bvmatch(&op->ore_reqoid, &whoami)) {
            if (BER_BVISEMPTY(&op->o_ndn)) return SLAP_CB_CONTINUE;
            operation = "whoami";
        } else if (bvmatch(&op->ore_reqoid, &cancel)) operation = "cancel";
        else operation = "extended";
        break;
    }
    if (authorize_connection(op, operation, 1) == LDAP_SUCCESS &&
        (!search_state(op) || initialize_access_policy(op, search_state(op), operation) == LDAP_SUCCESS) &&
        recheck_proxy_grant(op)) {
        if (search_state(op)) bind_sync_checkpoint(op, search_state(op));
        return SLAP_CB_CONTINUE;
    }
    if (op->o_tag == LDAP_REQ_ABANDON) return LDAP_SUCCESS;
    send_ldap_error(op, reply, LDAP_INSUFFICIENT_ACCESS, "Authorization is unavailable.");
    return LDAP_INSUFFICIENT_ACCESS;
}

int init_module(int argc, char *argv[])
{
    const char *text;
    const char *private_names[] = {"userPassword", "sphDirectoryKey", "sphCredentialVersion", "sphScramVerifier",
        "sphCredentialOperation", "sphPasswordHistory", "sphProjectionVersion", "sphDirectoryState"};
    unsigned index;
    int result;
    (void)argc; (void)argv;
    result = slap_str2ad("sphDirectoryKey", &directory_key, &text);
    if (result != LDAP_SUCCESS) return result;
    result = slap_str2ad("sphCredentialVersion", &credential_version, &text);
    if (result != LDAP_SUCCESS) return result;
    for (index = 0; index < sizeof(private_names) / sizeof(private_names[0]); index++) {
        result = slap_str2ad(private_names[index], &private_attributes[index], &text);
        if (result != LDAP_SUCCESS) return result;
    }
    sph_gate.on_bi.bi_type = "sph-gate";
    sph_gate.on_bi.bi_flags = SLAPO_BFLAG_SINGLE | SLAPO_BFLAG_GLOBONLY;
    sph_gate.on_bi.bi_db_open = gate_open;
    sph_gate.on_bi.bi_op_search = gate_operation;
    sph_gate.on_bi.bi_op_compare = gate_operation;
    sph_gate.on_bi.bi_op_add = gate_operation;
    sph_gate.on_bi.bi_op_modify = gate_operation;
    sph_gate.on_bi.bi_op_delete = gate_operation;
    sph_gate.on_bi.bi_op_modrdn = gate_operation;
    sph_gate.on_bi.bi_op_abandon = gate_operation;
    sph_gate.on_bi.bi_extended = gate_operation;
    sph_gate.on_response = gate_search_response;
    result = overlay_register(&sph_gate);
    return result;
}
