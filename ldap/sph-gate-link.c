/* SPH's mandatory authorization hook. The gate overlay installs the callback. */
static int (*sph_authorizer)(Operation *, struct berval *, const char *) = NULL;
static int (*sph_capture)(Operation *, Entry *) = NULL;
static int (*sph_proxy_authorizer)(Operation *, struct berval *) = NULL;
static int (*sph_access_authorizer)(Operation *, Entry *, AttributeDescription *, slap_access_t) = NULL;
static void *(*sph_sync_retain)(Operation *) = NULL;
static void (*sph_sync_release)(void *) = NULL;
static int (*sph_sync_check)(Operation *) = NULL;
static int (*sph_search_match)(Operation *, void *) = NULL;

void sph_ldap_set_sync_policy(void *(*retain)(Operation *), void (*release)(void *), int (*check)(Operation *),
    int (*match)(Operation *, void *))
{
    sph_sync_retain = retain;
    sph_sync_release = release;
    sph_sync_check = check;
    sph_search_match = match;
}

void *sph_ldap_retain_search_policy(Operation *op)
{
    return sph_sync_retain ? sph_sync_retain(op) : NULL;
}

void sph_ldap_release_search_policy(void *context)
{
    if (context && sph_sync_release) sph_sync_release(context);
}

int sph_ldap_match_search_policy(Operation *op, void *context)
{
    return context && sph_search_match ? sph_search_match(op, context) : LDAP_INSUFFICIENT_ACCESS;
}

void sph_ldap_retain_sync_policy(Operation *source, Operation *target)
{
    target->o_sph_sync_context = sph_sync_retain ? sph_sync_retain(source) : NULL;
}

void sph_ldap_release_sync_policy(Operation *op)
{
    if (op->o_sph_sync_context && sph_sync_release) sph_sync_release(op->o_sph_sync_context);
    op->o_sph_sync_context = NULL;
}

int sph_ldap_check_sync_policy(Operation *op)
{
    return sph_sync_check ? sph_sync_check(op) : LDAP_UNAVAILABLE;
}

void sph_ldap_set_access_authorizer(int (*authorizer)(Operation *, Entry *, AttributeDescription *, slap_access_t))
{
    sph_access_authorizer = authorizer;
}

int sph_ldap_authorize_access(Operation *op, Entry *entry, AttributeDescription *attribute, slap_access_t access)
{
    if (!sph_access_authorizer) return !op || !op->o_conn || op->o_is_auth_check || BER_BVISEMPTY(&op->o_ndn);
    return sph_access_authorizer(op, entry, attribute, access);
}

void sph_ldap_reset_credentials(Connection *connection)
{
    ldap_pvt_thread_mutex_lock(&connection->c_sph_mutex);
    connection->c_sph_subject_count = 0;
    ldap_pvt_thread_mutex_unlock(&connection->c_sph_mutex);
}

void sph_ldap_set_authorizer(int (*authorizer)(Operation *, struct berval *, const char *),
    int (*capture)(Operation *, Entry *))
{
    sph_authorizer = authorizer;
    sph_capture = capture;
}

int sph_ldap_authorize(Operation *op, struct berval *dn, const char *operation)
{
    if (!sph_authorizer) return LDAP_UNAVAILABLE;
    return sph_authorizer(op, dn, operation);
}

void sph_ldap_set_proxy_authorizer(int (*authorizer)(Operation *, struct berval *))
{
    sph_proxy_authorizer = authorizer;
}

int sph_ldap_authorize_proxy(Operation *op, struct berval *target)
{
    return sph_proxy_authorizer ? sph_proxy_authorizer(op, target) : LDAP_INAPPROPRIATE_AUTH;
}

int sph_ldap_capture_credentials(Operation *op, Entry *entry)
{
    if (!sph_capture) return LDAP_UNAVAILABLE;
    return sph_capture(op, entry);
}
