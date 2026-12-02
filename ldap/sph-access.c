/* Native, per-operation SPH directory scope and attribute restrictions.
 * Included by sph-gate.c. Signed policy snapshots intersect every original and
 * effective identity and are revalidated before streaming each response.
 */
static int policy_field(GatePolicy *policy, size_t *offset, struct berval *value, size_t maximum)
{
    size_t length;
    if (*offset > policy->length || policy->length - *offset < 2) return 0;
    length = (size_t)policy->packet[*offset] * 256 + policy->packet[*offset + 1];
    *offset += 2;
    if (!length || length > maximum || length > policy->length - *offset ||
        memchr(policy->packet + *offset, 0, length)) return 0;
    value->bv_val = (char *)policy->packet + *offset;
    value->bv_len = length;
    *offset += length;
    return 1;
}

static void release_policy(GatePolicy *policy, void *context)
{
    ber_memfree_x(policy->base.bv_val, context);
    ber_memfree_x(policy->directory_base.bv_val, context);
    ber_memfree_x(policy->packet, context);
    policy->base.bv_val = policy->directory_base.bv_val = NULL;
    policy->packet = NULL;
}

static int policy_dn(GatePolicy *policy, size_t *offset, struct berval *normalized, void *context)
{
    struct berval value;
    char text[4097];
    if (!policy_field(policy, offset, &value, sizeof(text) - 1)) return 0;
    memcpy(text, value.bv_val, value.bv_len); text[value.bv_len] = 0;
    value.bv_val = text;
    return dnNormalize(0, NULL, NULL, &value, normalized, context) == LDAP_SUCCESS;
}

static int fetch_policy(Operation *op, GatePolicy *policy, const char *key,
    unsigned long version, const char *operation, void *context)
{
    char body[256];
    struct berval value;
    size_t offset = 0;
    unsigned set, index;
    int length = snprintf(body, sizeof(body),
        "{\"subjectKey\":\"%s\",\"credentialVersion\":%lu,\"operation\":\"%s\",\"purpose\":\"%s\",\"policy\":true}",
        key, version, operation, internal_listener(op) ? "credential_store" : "application");
    if (length <= 0 || length >= (int)sizeof(body) || !socket_request(body, (size_t)length, policy, context)) goto invalid;
    if (!policy_field(policy, &offset, &value, 128)) goto invalid; /* revision */
    if (!policy_dn(policy, &offset, &policy->base, context)) goto invalid;
    if (!policy_dn(policy, &offset, &policy->directory_base, context)) goto invalid;
    if (BER_BVISEMPTY(&policy->directory_base) || !dnIsSuffix(&policy->base, &policy->directory_base) || offset >= policy->length) goto invalid;
    policy->set_count = policy->packet[offset++];
    if (!policy->set_count || policy->set_count > 2) goto invalid;
    for (set = 0; set < policy->set_count; set++) {
        if (offset >= policy->length) goto invalid;
        policy->counts[set] = policy->packet[offset++];
        if (!policy->counts[set] || policy->counts[set] > 128) goto invalid;
        for (index = 0; index < policy->counts[set]; index++) {
            char name[257];
            const char *text;
            if (!policy_field(policy, &offset, &value, sizeof(name) - 1)) goto invalid;
            memcpy(name, value.bv_val, value.bv_len); name[value.bv_len] = 0;
            if (slap_str2ad(name, &policy->attributes[set][index], &text) != LDAP_SUCCESS) goto invalid;
        }
    }
    if (offset != policy->length) goto invalid;
    memcpy(policy->key, key, 37); policy->version = version;
    return LDAP_SUCCESS;
invalid:
    release_policy(policy, context);
    return LDAP_INSUFFICIENT_ACCESS;
}

static int initialize_access_policy(Operation *op, GateSearchState *state, const char *operation)
{
    char keys[3][37];
    unsigned long versions[3];
    unsigned count, index;
    BackendDB *backend = select_backend(&op->o_ndn, 0);
    if (backend && private_provisioner(op, &op->o_ndn, backend)) {
        state->private_access = 1;
        return LDAP_SUCCESS;
    }
    ldap_pvt_thread_mutex_lock(&op->o_conn->c_sph_mutex);
    count = op->o_conn->c_sph_subject_count;
    if (count <= 2) {
        memcpy(keys, op->o_conn->c_sph_subject_keys, sizeof(op->o_conn->c_sph_subject_keys));
        memcpy(versions, op->o_conn->c_sph_versions, sizeof(op->o_conn->c_sph_versions));
    }
    ldap_pvt_thread_mutex_unlock(&op->o_conn->c_sph_mutex);
    if (!count || count > 2) return LDAP_INSUFFICIENT_ACCESS;
    if (state->effective_key[0]) {
        for (index = 0; index < count; index++) if (!strcmp(keys[index], state->effective_key)) break;
        if (index < count && versions[index] != state->effective_version) return LDAP_INSUFFICIENT_ACCESS;
        if (index == count) {
            memcpy(keys[count], state->effective_key, 37);
            versions[count++] = state->effective_version;
        }
    }
    for (index = 0; index < count; index++) {
        if (fetch_policy(op, &state->policies[index], keys[index], versions[index], operation, op->o_tmpmemctx) != LDAP_SUCCESS)
            return LDAP_INSUFFICIENT_ACCESS;
    }
    state->policy_count = count;
    return LDAP_SUCCESS;
}

static int refresh_access_policy(Operation *op, GateSearchState *state)
{
    unsigned index;
    if (state->private_access) return LDAP_SUCCESS;
    if (!state->policy_count) return LDAP_INSUFFICIENT_ACCESS;
    for (index = 0; index < state->policy_count; index++) {
        GatePolicy current = {0};
        GatePolicy *expected = &state->policies[index];
        int equal;
        if (fetch_policy(op, &current, expected->key, expected->version, "search", NULL) != LDAP_SUCCESS)
            return LDAP_INSUFFICIENT_ACCESS;
        equal = current.length == expected->length && !memcmp(current.packet, expected->packet, current.length);
        release_policy(&current, NULL);
        if (!equal) return LDAP_INSUFFICIENT_ACCESS;
    }
    return LDAP_SUCCESS;
}

/* Sync and cached sort operations outlive the original request arena. */
static void release_sync_policy(void *context)
{
    GateSearchState *state = context;
    unsigned index;
    for (index = 0; index < state->policy_count; index++) release_policy(&state->policies[index], NULL);
    ch_free(state);
}

static void *retain_sync_policy(Operation *op)
{
    GateSearchState *source = search_state(op), *state;
    unsigned index;
    if (!source) {
        if (op->o_tag != LDAP_REQ_SEARCH || !BER_BVISEMPTY(&op->o_ndn) ||
            !BER_BVISEMPTY(&op->o_req_ndn) || op->ors_scope != LDAP_SCOPE_BASE) return NULL;
        state = ch_calloc(1, sizeof(*state));
        state->anonymous_metadata = 1;
        return state;
    }
    if (source->denied || source->policy_count > 3) return NULL;
    state = ch_calloc(1, sizeof(*state));
    state->private_access = source->private_access;
    state->policy_count = source->policy_count;
    for (index = 0; index < source->policy_count; index++) {
        GatePolicy *target = &state->policies[index], *original = &source->policies[index];
        *target = *original;
        target->packet = NULL;
        BER_BVZERO(&target->base);
        BER_BVZERO(&target->directory_base);
        target->packet = ber_memalloc(original->length);
        if (!target->packet || !ber_dupbv(&target->base, &original->base) ||
            !ber_dupbv(&target->directory_base, &original->directory_base)) {
            release_sync_policy(state);
            return NULL;
        }
        memcpy(target->packet, original->packet, original->length);
    }
    return state;
}

/* Compare freshly fetched policy and all identities before using cached keys.
 * This comparison performs no network I/O and owns neither snapshot. */
static int match_search_policy(Operation *op, void *context)
{
    GateSearchState *current = search_state(op), *saved = context;
    unsigned index;
    if (!saved) return LDAP_INSUFFICIENT_ACCESS;
    if (saved->anonymous_metadata)
        return !current && BER_BVISEMPTY(&op->o_ndn) && BER_BVISEMPTY(&op->o_req_ndn) &&
            op->ors_scope == LDAP_SCOPE_BASE ? LDAP_SUCCESS : LDAP_INSUFFICIENT_ACCESS;
    if (!current || current->denied || current->private_access != saved->private_access ||
        current->policy_count != saved->policy_count) return LDAP_INSUFFICIENT_ACCESS;
    for (index = 0; index < saved->policy_count; index++) {
        GatePolicy *before = &saved->policies[index], *after = &current->policies[index];
        if (strcmp(before->key, after->key) || before->version != after->version ||
            before->length != after->length || memcmp(before->packet, after->packet, before->length))
            return LDAP_INSUFFICIENT_ACCESS;
    }
    return LDAP_SUCCESS;
}

static int check_sync_policy(Operation *op)
{
    GateSearchState *state = search_state(op);
    if (!state || state->denied) return LDAP_INSUFFICIENT_ACCESS;
    return refresh_access_policy(op, state);
}

static int schema_metadata(Operation *op, Entry *entry)
{
    return op->o_tag == LDAP_REQ_SEARCH && op->ors_scope == LDAP_SCOPE_BASE &&
        frontendDB->be_schemandn.bv_val && bvmatch(&entry->e_nname, &frontendDB->be_schemandn) &&
        bvmatch(&op->o_req_ndn, &frontendDB->be_schemandn);
}

static int authorize_access(Operation *op, Entry *entry, AttributeDescription *attribute, slap_access_t access)
{
    GateSearchState *state;
    unsigned index, set, candidate;
    int allowed;
    if (!op || !op->o_conn || op->o_is_auth_check) return 1;
    if (op->o_tag == LDAP_REQ_BIND && ACL_LEVEL(access) <= ACL_AUTH) return 1;
    {
        BackendDB *backend = select_backend(&op->o_ndn, 0);
        if (backend && private_provisioner(op, &op->o_ndn, backend)) return 1;
    }
    if (op->o_tag == LDAP_REQ_SEARCH && op->ors_scope == LDAP_SCOPE_BASE &&
        BER_BVISEMPTY(&op->o_req_ndn) && BER_BVISEMPTY(&entry->e_nname)) return 1;
    state = search_state(op);
    if (state && state->private_access) return 1;
    if (!state || state->denied || !state->policy_count || ACL_LEVEL(access) > ACL_READ) return 0;
    if (schema_metadata(op, entry)) return 1;
    for (index = 0; index < sizeof(private_attributes) / sizeof(private_attributes[0]); index++)
        if (is_ad_subtype(attribute, private_attributes[index])) return 0;
    for (index = 0; index < state->policy_count; index++) {
        GatePolicy *policy = &state->policies[index];
        if (!dnIsSuffix(&entry->e_nname, &policy->base)) return 0;
        if (attribute == slap_schema.si_ad_entry) continue;
        for (set = 0; set < policy->set_count; set++) {
            allowed = 0;
            for (candidate = 0; candidate < policy->counts[set]; candidate++) {
                if (is_ad_subtype(attribute, policy->attributes[set][candidate])) { allowed = 1; break; }
            }
            if (!allowed) return 0;
        }
    }
    return 1;
}
