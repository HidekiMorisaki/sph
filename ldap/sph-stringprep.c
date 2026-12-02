/* SPH LDAP matching preparation, RFC 4518 sections 2.1-2.6.1 and Appendix A.
 * Unicode 3.2 case folding, NFKC and prohibited tables come from GNU libidn.
 * Equality/DN keys omit the common boundary padding. Substring evaluation
 * restores that padding and uses the RFC's initial/any/final representation.
 */
#include <stdint.h>
#include <stringprep.h>

static int sph_utf8_next(const unsigned char *bytes, size_t length,
    size_t *offset, uint32_t *codepoint)
{
    unsigned char first;
    unsigned count, index;
    uint32_t value, minimum;
    if (*offset >= length) return 0;
    first = bytes[(*offset)++];
    if (first < 0x80) { *codepoint = first; return 1; }
    if (first >= 0xc2 && first <= 0xdf) { count = 1; value = first & 0x1f; minimum = 0x80; }
    else if (first >= 0xe0 && first <= 0xef) { count = 2; value = first & 0x0f; minimum = 0x800; }
    else if (first >= 0xf0 && first <= 0xf4) { count = 3; value = first & 0x07; minimum = 0x10000; }
    else return 0;
    if (count > length - *offset) return 0;
    for (index = 0; index < count; index++) {
        unsigned char byte = bytes[(*offset)++];
        if ((byte & 0xc0) != 0x80) return 0;
        value = value << 6 | (byte & 0x3f);
    }
    if (value < minimum || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return 0;
    *codepoint = value;
    return 1;
}

static int sph_utf8_validate(struct berval *value)
{
    size_t offset = 0;
    uint32_t codepoint;
    while (offset < value->bv_len) {
        if (!sph_utf8_next((unsigned char *)value->bv_val, value->bv_len, &offset, &codepoint))
            return LDAP_INVALID_SYNTAX;
    }
    return LDAP_SUCCESS;
}

static int sph_mapping(uint32_t *value)
{
    uint32_t c = *value;
    if ((c >= 0x0009 && c <= 0x000d) || c == 0x0085 || c == 0x0020 ||
        c == 0x00a0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
        c == 0x2028 || c == 0x2029 || c == 0x202f || c == 0x205f || c == 0x3000) {
        *value = 0x20;
        return 1;
    }
    if (c == 0x00ad || c == 0x1806 || c == 0x034f || (c >= 0x180b && c <= 0x180d) ||
        (c >= 0xfe00 && c <= 0xfe0f) || c == 0xfffc || c <= 0x0008 ||
        (c >= 0x000e && c <= 0x001f) || (c >= 0x007f && c <= 0x0084) ||
        (c >= 0x0086 && c <= 0x009f) || c == 0x06dd || c == 0x070f || c == 0x180e ||
        (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) ||
        (c >= 0x2060 && c <= 0x2063) || (c >= 0x206a && c <= 0x206f) || c == 0xfeff ||
        (c >= 0xfff9 && c <= 0xfffb) || (c >= 0x1d173 && c <= 0x1d17a) ||
        c == 0xe0001 || (c >= 0xe0020 && c <= 0xe007f)) return 0;
    return 1;
}

static int sph_combining(uint32_t codepoint)
{
    static const uint32_t ranges[][2] = {
        {0x0300,0x034f},{0x0360,0x036f},{0x0483,0x0486},{0x0488,0x0489},{0x0591,0x05a1},
        {0x05a3,0x05b9},{0x05bb,0x05bc},{0x05bf,0x05bf},{0x05c1,0x05c2},{0x05c4,0x05c4},
        {0x064b,0x0655},{0x0670,0x0670},{0x06d6,0x06dc},{0x06de,0x06e4},{0x06e7,0x06e8},
        {0x06ea,0x06ed},{0x0711,0x0711},{0x0730,0x074a},{0x07a6,0x07b0},{0x0901,0x0903},
        {0x093c,0x093c},{0x093e,0x094f},{0x0951,0x0954},{0x0962,0x0963},{0x0981,0x0983},
        {0x09bc,0x09bc},{0x09be,0x09c4},{0x09c7,0x09c8},{0x09cb,0x09cd},{0x09d7,0x09d7},
        {0x09e2,0x09e3},{0x0a02,0x0a02},{0x0a3c,0x0a3c},{0x0a3e,0x0a42},{0x0a47,0x0a48},
        {0x0a4b,0x0a4d},{0x0a70,0x0a71},{0x0a81,0x0a83},{0x0abc,0x0abc},{0x0abe,0x0ac5},
        {0x0ac7,0x0ac9},{0x0acb,0x0acd},{0x0b01,0x0b03},{0x0b3c,0x0b3c},{0x0b3e,0x0b43},
        {0x0b47,0x0b48},{0x0b4b,0x0b4d},{0x0b56,0x0b57},{0x0b82,0x0b82},{0x0bbe,0x0bc2},
        {0x0bc6,0x0bc8},{0x0bca,0x0bcd},{0x0bd7,0x0bd7},{0x0c01,0x0c03},{0x0c3e,0x0c44},
        {0x0c46,0x0c48},{0x0c4a,0x0c4d},{0x0c55,0x0c56},{0x0c82,0x0c83},{0x0cbe,0x0cc4},
        {0x0cc6,0x0cc8},{0x0cca,0x0ccd},{0x0cd5,0x0cd6},{0x0d02,0x0d03},{0x0d3e,0x0d43},
        {0x0d46,0x0d48},{0x0d4a,0x0d4d},{0x0d57,0x0d57},{0x0d82,0x0d83},{0x0dca,0x0dca},
        {0x0dcf,0x0dd4},{0x0dd6,0x0dd6},{0x0dd8,0x0ddf},{0x0df2,0x0df3},{0x0e31,0x0e31},
        {0x0e34,0x0e3a},{0x0e47,0x0e4e},{0x0eb1,0x0eb1},{0x0eb4,0x0eb9},{0x0ebb,0x0ebc},
        {0x0ec8,0x0ecd},{0x0f18,0x0f19},{0x0f35,0x0f35},{0x0f37,0x0f37},{0x0f39,0x0f39},
        {0x0f3e,0x0f3f},{0x0f71,0x0f84},{0x0f86,0x0f87},{0x0f90,0x0f97},{0x0f99,0x0fbc},
        {0x0fc6,0x0fc6},{0x102c,0x1032},{0x1036,0x1039},{0x1056,0x1059},{0x1712,0x1714},
        {0x1732,0x1734},{0x1752,0x1753},{0x1772,0x1773},{0x17b4,0x17d3},{0x180b,0x180d},
        {0x18a9,0x18a9},{0x20d0,0x20ea},{0x302a,0x302f},{0x3099,0x309a},{0xfb1e,0xfb1e},
        {0xfe00,0xfe0f},{0xfe20,0xfe23},{0x1d165,0x1d169},{0x1d16d,0x1d172},{0x1d17b,0x1d182},
        {0x1d185,0x1d18b},{0x1d1aa,0x1d1ad}
    };
    size_t left = 0, right = sizeof(ranges) / sizeof(ranges[0]);
    while (left < right) {
        size_t middle = left + (right - left) / 2;
        if (codepoint < ranges[middle][0]) right = middle;
        else if (codepoint > ranges[middle][1]) left = middle + 1;
        else return 1;
    }
    return 0;
}

static size_t sph_table_size(const Stringprep_table_element *table)
{
    size_t count = 0;
    while (table[count].start || table[count].end) count++;
    return count;
}

static int sph_prepare_codepoints(uint32_t *points, size_t *length, size_t capacity, int ignore_case)
{
    static const Stringprep_table_element replacement[] = {{0xfffd,0,{0}}};
    Stringprep_profile profile[9] = {{0}};
    const Stringprep_table_element *prohibited[] = {
        stringprep_rfc3454_C_3, stringprep_rfc3454_C_4, stringprep_rfc3454_C_5,
        stringprep_rfc3454_C_8, stringprep_rfc3454_A_1
    };
    size_t index, next = 0;
    if (ignore_case) {
        profile[next].operation = STRINGPREP_MAP_TABLE;
        profile[next].table = stringprep_rfc3454_B_2;
        profile[next++].table_size = sph_table_size(stringprep_rfc3454_B_2);
    }
    profile[next++].operation = STRINGPREP_NFKC;
    for (index = 0; index < sizeof(prohibited) / sizeof(prohibited[0]); index++) {
        profile[next].operation = STRINGPREP_PROHIBIT_TABLE;
        profile[next].table = prohibited[index];
        profile[next++].table_size = sph_table_size(prohibited[index]);
    }
    profile[next].operation = STRINGPREP_PROHIBIT_TABLE;
    profile[next].table = replacement;
    profile[next].table_size = 1;
    return stringprep_4i(points, length, capacity, 0, profile) == STRINGPREP_OK;
}

static int sph_insignificant_space(uint32_t *points, size_t length, size_t index)
{
    return points[index] == 0x20 && (index + 1 == length || !sph_combining(points[index + 1]));
}

static int sph_utf8_normalize(slap_mask_t use, MatchingRule *rule,
    struct berval *input, struct berval *output, void *context)
{
    uint32_t *points, codepoint;
    size_t capacity, length = 0, offset = 0, index, start, end, position = 0;
    int initial = (use & SLAP_MR_SUBSTR_INITIAL) == SLAP_MR_SUBSTR_INITIAL;
    int any = (use & SLAP_MR_SUBSTR_ANY) == SLAP_MR_SUBSTR_ANY;
    int final = (use & SLAP_MR_SUBSTR_FINAL) == SLAP_MR_SUBSTR_FINAL;
    int substring = initial || any || final;
    int leading, trailing;
    char encoded[8];
    if (input->bv_len > (SIZE_MAX / sizeof(uint32_t) - 64) / 20) return LDAP_OTHER;
    capacity = input->bv_len * 20 + 64;
    points = ber_memalloc_x(capacity * sizeof(uint32_t), context);
    if (!points) return LDAP_OTHER;
    while (offset < input->bv_len) {
        if (!sph_utf8_next((unsigned char *)input->bv_val, input->bv_len, &offset, &codepoint)) goto invalid;
        if (sph_mapping(&codepoint)) points[length++] = codepoint;
    }
    if (!sph_prepare_codepoints(points, &length, capacity,
        !SLAP_MR_ASSOCIATED(rule, slap_schema.si_mr_caseExactMatch))) goto invalid;
    if (length > (SIZE_MAX - 3) / 8) goto invalid;
    start = 0;
    while (start < length && sph_insignificant_space(points, length, start)) start++;
    end = length;
    while (end > start && sph_insignificant_space(points, length, end - 1)) end--;
    /* A compact equality key retains one all-space marker. Substring keys use
     * one space for this case as required by RFC 4518 section 2.6.1. */
    if (start == length) {
        output->bv_val = ber_memalloc_x(2, context);
        if (!output->bv_val) { ber_memfree_x(points, context); return LDAP_OTHER; }
        output->bv_val[0] = ' '; output->bv_val[1] = 0; output->bv_len = 1;
        ber_memfree_x(points, context);
        return LDAP_SUCCESS;
    }
    output->bv_val = ber_memalloc_x(length * 8 + 3, context);
    if (!output->bv_val) { ber_memfree_x(points, context); return LDAP_OTHER; }
    leading = substring && (initial || start > 0);
    trailing = substring && (final || end < length);
    if (leading) output->bv_val[position++] = ' ';
    for (index = start; index < end; index++) {
        if (sph_insignificant_space(points, length, index)) {
            while (index + 1 < end && sph_insignificant_space(points, length, index + 1)) index++;
            output->bv_val[position++] = ' '; output->bv_val[position++] = ' ';
        } else {
            int size = ldap_x_ucs4_to_utf8(points[index], encoded);
            if (size <= 0) { ber_memfree_x(output->bv_val, context); goto invalid; }
            memcpy(output->bv_val + position, encoded, (size_t)size);
            position += (size_t)size;
        }
    }
    if (trailing) output->bv_val[position++] = ' ';
    output->bv_val[position] = 0;
    output->bv_len = position;
    ber_memfree_x(points, context);
    return LDAP_SUCCESS;
invalid:
    ber_memfree_x(points, context);
    return LDAP_INVALID_SYNTAX;
}

static int sph_padded_value(struct berval *value, struct berval *output, void *context)
{
    int all_spaces = value->bv_len == 1 && value->bv_val[0] == ' ';
    if (value->bv_len > SIZE_MAX - 3) return LDAP_OTHER;
    output->bv_len = all_spaces ? 2 : value->bv_len + 2;
    output->bv_val = ber_memalloc_x(output->bv_len + 1, context);
    if (!output->bv_val) return LDAP_OTHER;
    output->bv_val[0] = ' ';
    if (!all_spaces) memcpy(output->bv_val + 1, value->bv_val, value->bv_len);
    output->bv_val[output->bv_len - 1] = ' '; output->bv_val[output->bv_len] = 0;
    return LDAP_SUCCESS;
}

static int sph_substrings_match(int *match, struct berval *value, SubstringsAssertion *assertion)
{
    struct berval padded;
    size_t length, offset = 0, index;
    char *prepared;
    int result = sph_padded_value(value, &padded, NULL);
    if (result != LDAP_SUCCESS) return result;
    length = padded.bv_len;
    prepared = padded.bv_val;
    *match = 1;
    if (!BER_BVISNULL(&assertion->sa_initial)) {
        if (assertion->sa_initial.bv_len > length || memcmp(prepared, assertion->sa_initial.bv_val, assertion->sa_initial.bv_len)) goto done;
        offset = assertion->sa_initial.bv_len;
    }
    if (assertion->sa_any) {
        for (index = 0; !BER_BVISNULL(&assertion->sa_any[index]); index++) {
            struct berval *part = &assertion->sa_any[index];
            size_t candidate;
            int found = 0;
            if (part->bv_len > length - offset) goto done;
            for (candidate = offset; candidate <= length - part->bv_len; candidate++) {
                if (!memcmp(prepared + candidate, part->bv_val, part->bv_len)) {
                    offset = candidate + part->bv_len; found = 1; break;
                }
            }
            if (!found) goto done;
        }
    }
    if (!BER_BVISNULL(&assertion->sa_final) &&
        (assertion->sa_final.bv_len > length - offset ||
         memcmp(prepared + length - assertion->sa_final.bv_len, assertion->sa_final.bv_val, assertion->sa_final.bv_len))) goto done;
    *match = 0;
done:
    ber_memfree(prepared);
    return LDAP_SUCCESS;
}

static int sph_substrings_indexer(slap_mask_t use, slap_mask_t flags,
    Syntax *syntax, MatchingRule *rule, struct berval *prefix,
    BerVarray values, BerVarray *keys, void *context)
{
    size_t count = 0, index;
    BerVarray padded;
    int result = LDAP_SUCCESS;
    while (!BER_BVISNULL(&values[count])) count++;
    if (count >= SIZE_MAX / sizeof(struct berval)) return LDAP_OTHER;
    padded = ber_memcalloc_x(count + 1, sizeof(struct berval), context);
    if (!padded) return LDAP_OTHER;
    for (index = 0; index < count; index++) {
        result = sph_padded_value(&values[index], &padded[index], context);
        if (result != LDAP_SUCCESS) goto done;
    }
    result = octetStringSubstringsIndexer(use, flags, syntax, rule, prefix, padded, keys, context);
done:
    ber_bvarray_free_x(padded, context);
    return result;
}
