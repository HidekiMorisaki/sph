/* LDAP Sync checkpoints are scoped to the authenticated search that produced them. */
#include <sodium.h>

static unsigned char sph_sync_key[crypto_auth_hmacsha256_KEYBYTES];
static const char sph_sync_marker[] = "sph1:";
enum {
    SPH_SYNC_MAC_HEX = 2 * crypto_auth_hmacsha256_BYTES,
    SPH_SYNC_HEADER = sizeof(sph_sync_marker) - 1 + SPH_SYNC_MAC_HEX
};

static void sph_sync_signature(Operation *op, const struct berval *cookie, char *hex)
{
    crypto_auth_hmacsha256_state state;
    unsigned char mac[crypto_auth_hmacsha256_BYTES];

    crypto_auth_hmacsha256_init(&state, sph_sync_key, sizeof(sph_sync_key));
    crypto_auth_hmacsha256_update(&state, op->o_sph_sync_digest, sizeof(op->o_sph_sync_digest));
    crypto_auth_hmacsha256_update(&state, (const unsigned char *)cookie->bv_val, cookie->bv_len);
    crypto_auth_hmacsha256_final(&state, mac);
    sodium_bin2hex(hex, SPH_SYNC_MAC_HEX + 1, mac, sizeof(mac));
    sodium_memzero(&state, sizeof(state));
}

static void sph_sync_put_cookie(Operation *op, BerElement *ber, ber_tag_t tag, struct berval *cookie)
{
    struct berval wire = *cookie;

    if (op->o_sph_sync_bound && !BER_BVISEMPTY(cookie)) {
        wire.bv_len += SPH_SYNC_HEADER;
        wire.bv_val = op->o_tmpalloc(wire.bv_len + 1, op->o_tmpmemctx);
        memcpy(wire.bv_val, sph_sync_marker, sizeof(sph_sync_marker) - 1);
        sph_sync_signature(op, cookie, wire.bv_val + sizeof(sph_sync_marker) - 1);
        memcpy(wire.bv_val + SPH_SYNC_HEADER, cookie->bv_val, cookie->bv_len);
        wire.bv_val[wire.bv_len] = '\0';
    }

    if (tag) ber_printf(ber, "tO", tag, &wire);
    else ber_printf(ber, "O", &wire);
    if (wire.bv_val != cookie->bv_val) op->o_tmpfree(wire.bv_val, op->o_tmpmemctx);
}

static int sph_sync_open_cookie(Operation *op, struct berval *wire)
{
    struct berval native;
    char hex[SPH_SYNC_MAC_HEX + 1];

    if (!op->o_sph_sync_bound || BER_BVISEMPTY(wire)) return 1;
    if (wire->bv_len <= SPH_SYNC_HEADER ||
        memcmp(wire->bv_val, sph_sync_marker, sizeof(sph_sync_marker) - 1)) return 0;

    native.bv_val = wire->bv_val + SPH_SYNC_HEADER;
    native.bv_len = wire->bv_len - SPH_SYNC_HEADER;
    sph_sync_signature(op, &native, hex);
    if (sodium_memcmp(wire->bv_val + sizeof(sph_sync_marker) - 1, hex, SPH_SYNC_MAC_HEX)) return 0;

    memmove(wire->bv_val, native.bv_val, native.bv_len);
    wire->bv_len = native.bv_len;
    wire->bv_val[wire->bv_len] = '\0';
    return 1;
}
