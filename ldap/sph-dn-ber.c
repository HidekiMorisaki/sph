/* RFC 4514 hexadecimal AVAs for standard LDAP naming syntaxes.
 * Included by OpenLDAP dn.c before its schema-aware AVA normalization.
 */
#include <string.h>
#include <openssl/asn1.h>
#include <openssl/bn.h>
#include <openssl/err.h>
#include <openssl/objects.h>

enum { SPH_DN_DIRECTORY_STRING = -2 };
static const struct {
    const char *oid;
    int type;
} sph_dn_ber_syntaxes[] = {
    {"1.3.6.1.4.1.1466.115.121.1.15", SPH_DN_DIRECTORY_STRING},
    {"1.3.6.1.4.1.1466.115.121.1.11", V_ASN1_PRINTABLESTRING},
    {"1.3.6.1.4.1.1466.115.121.1.44", V_ASN1_PRINTABLESTRING},
    {"1.3.6.1.4.1.1466.115.121.1.26", V_ASN1_IA5STRING},
    {"1.3.6.1.4.1.1466.115.121.1.36", V_ASN1_NUMERICSTRING},
    {"1.3.6.1.4.1.1466.115.121.1.50", V_ASN1_PRINTABLESTRING},
    {"1.3.6.1.4.1.1466.115.121.1.24", V_ASN1_GENERALIZEDTIME},
    {"1.3.6.1.4.1.1466.115.121.1.27", V_ASN1_INTEGER},
    {"1.3.6.1.4.1.1466.115.121.1.38", V_ASN1_OBJECT},
    {"1.3.6.1.4.1.1466.115.121.1.7", V_ASN1_BOOLEAN},
    {"1.3.6.1.4.1.1466.115.121.1.40", V_ASN1_OCTET_STRING},
    {"1.3.6.1.4.1.1466.115.121.1.6", V_ASN1_BIT_STRING}
};

int sph_dn_ber_value(AttributeDescription *attribute, struct berval *input,
    struct berval *output, void *context)
{
    const char *syntax = attribute->ad_type->sat_syntax->ssyn_oid;
    const unsigned char *cursor = (const unsigned char *)input->bv_val;
    ASN1_TYPE *value = NULL;
    unsigned char *converted = NULL;
    size_t index;
    int type, length = 0, expected = V_ASN1_UNDEF, result = LDAP_INVALID_SYNTAX;
    /* dn.c bounds the complete name before this per-AVA conversion. */
    if (!input->bv_len || input->bv_len > SLAP_LDAPDN_MAXLEN) return result;
    ERR_clear_error();
    value = d2i_ASN1_TYPE(NULL, &cursor, (long)input->bv_len);
    if (!value || cursor != (const unsigned char *)input->bv_val + input->bv_len) goto done;
    type = ASN1_TYPE_get(value);
    for (index = 0; index < sizeof(sph_dn_ber_syntaxes) / sizeof(sph_dn_ber_syntaxes[0]); index++) {
        if (strcmp(syntax, sph_dn_ber_syntaxes[index].oid) == 0) {
            expected = sph_dn_ber_syntaxes[index].type;
            break;
        }
    }
    if (expected == SPH_DN_DIRECTORY_STRING) {
        if (type != V_ASN1_UTF8STRING && type != V_ASN1_PRINTABLESTRING && type != V_ASN1_T61STRING &&
            type != V_ASN1_UNIVERSALSTRING && type != V_ASN1_BMPSTRING) goto done;
    } else if (expected != type || expected == V_ASN1_UNDEF) goto done;
    if (type == V_ASN1_PRINTABLESTRING) {
        Syntax *printable = syn_find("1.3.6.1.4.1.1466.115.121.1.44");
        struct berval encoded;
        length = ASN1_STRING_length(value->value.asn1_string);
        if (length < 0 || !printable || !printable->ssyn_validate) goto done;
        encoded.bv_len = (ber_len_t)length;
        encoded.bv_val = (char *)ASN1_STRING_get0_data(value->value.asn1_string);
        if (printable->ssyn_validate(printable, &encoded) != LDAP_SUCCESS) goto done;
    }
    switch (type) {
    case V_ASN1_INTEGER: {
        BIGNUM *number = ASN1_INTEGER_to_BN(value->value.integer, NULL);
        if (!number) goto done;
        converted = (unsigned char *)BN_bn2dec(number);
        BN_free(number);
        if (converted) length = (int)strlen((char *)converted);
        break;
    }
    case V_ASN1_OBJECT:
        length = OBJ_obj2txt(NULL, 0, value->value.object, 1);
        if (length <= 0) goto done;
        converted = OPENSSL_malloc((size_t)length + 1);
        if (!converted || OBJ_obj2txt((char *)converted, length + 1, value->value.object, 1) != length) goto done;
        break;
    case V_ASN1_BOOLEAN:
        converted = (unsigned char *)OPENSSL_strdup(value->value.boolean ? "TRUE" : "FALSE");
        if (converted) length = (int)strlen((char *)converted);
        break;
    case V_ASN1_BIT_STRING: {
        int bytes = ASN1_STRING_length(value->value.bit_string), bits, position;
        if (bytes < 0 || bytes > SLAP_LDAPDN_MAXLEN) goto done;
        bits = bytes * 8 - (int)(value->value.bit_string->flags & 7);
        if (bits < 0) goto done;
        converted = OPENSSL_malloc((size_t)bits + 4);
        if (!converted) goto done;
        converted[0] = '\'';
        for (position = 0; position < bits; position++)
            converted[position + 1] = ASN1_BIT_STRING_get_bit(value->value.bit_string, position) ? '1' : '0';
        converted[bits + 1] = '\'';
        converted[bits + 2] = 'B';
        converted[bits + 3] = 0;
        length = bits + 3;
        break;
    }
    case V_ASN1_OCTET_STRING:
    case V_ASN1_IA5STRING:
    case V_ASN1_NUMERICSTRING:
    case V_ASN1_GENERALIZEDTIME:
        length = ASN1_STRING_length(value->value.asn1_string);
        if (length < 0) goto done;
        converted = OPENSSL_malloc((size_t)length + 1);
        if (!converted) goto done;
        if (length) memcpy(converted, ASN1_STRING_get0_data(value->value.asn1_string), (size_t)length);
        converted[length] = 0;
        break;
    default:
        length = ASN1_STRING_to_UTF8(&converted, value->value.asn1_string);
        break;
    }
    if (length < 0 || !converted) goto done;
    output->bv_len = (ber_len_t)length;
    output->bv_val = ber_memalloc_x(output->bv_len + 1, context);
    if (!output->bv_val) goto done;
    memcpy(output->bv_val, converted, output->bv_len);
    output->bv_val[output->bv_len] = 0;
    result = LDAP_SUCCESS;
done:
    OPENSSL_free(converted);
    ASN1_TYPE_free(value);
    ERR_clear_error();
    return result;
}

/* Octet String values can contain non-UTF-8 bytes. Canonical BER preserves
 * those values and empty values while ordinary UTF-8 names keep their keys. */
static int sph_dn_ber_octets(struct berval *input, struct berval *output, void *context)
{
    BerElement *ber = ber_alloc_t(LBER_USE_DER);
    struct berval encoded = BER_BVNULL;
    int result = LDAP_OTHER;
    if (!ber) return result;
    if (ber_printf(ber, "O", input) == -1 || ber_flatten2(ber, &encoded, 0) == -1) goto done;
    output->bv_val = ber_memalloc_x(encoded.bv_len + 1, context);
    if (!output->bv_val) goto done;
    output->bv_len = encoded.bv_len;
    memcpy(output->bv_val, encoded.bv_val, encoded.bv_len);
    output->bv_val[encoded.bv_len] = 0;
    result = LDAP_SUCCESS;
done:
    ber_free(ber, 1);
    return result;
}
