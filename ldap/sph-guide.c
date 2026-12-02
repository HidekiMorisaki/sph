/* RFC 4517 sections 3.3.10 and 3.3.14. */
static int guide_alpha(char value)
{
    return (value >= 'A' && value <= 'Z') || (value >= 'a' && value <= 'z');
}

static int guide_oid(char *start, char *end)
{
    if (start == end) return 0;
    if (!guide_alpha(*start)) {
        struct berval value = {.bv_val = start, .bv_len = (ber_len_t)(end - start)};
        return memchr(start, '.', value.bv_len) && numericoidValidate(NULL, &value) == LDAP_SUCCESS;
    }
    for (char *position = start + 1; position < end; position++) {
        char value = *position;
        if (!guide_alpha(value) && (value < '0' || value > '9') && value != '-') return 0;
    }
    return 1;
}

static int guide_token(const char *start, const char *end, const char *literal)
{
    size_t length = (size_t)(end - start);
    return length == strlen(literal) && strncasecmp(start, literal, length) == 0;
}

static int guide_term(char *start, char *end)
{
    char *separator = memchr(start, '$', (size_t)(end - start));

    if (!separator) return guide_token(start, end, "?true") || guide_token(start, end, "?false");
    if (!guide_oid(start, separator)) return 0;
    start = separator + 1;
    return guide_token(start, end, "EQ") || guide_token(start, end, "SUBSTR") ||
        guide_token(start, end, "GE") || guide_token(start, end, "LE") || guide_token(start, end, "APPROX");
}

/* Parentheses delimit terms; no call stack is needed to validate nested criteria. */
static int guide_criteria(char *start, char *end)
{
    int pending_term = 1;
    size_t depth = 0;

    while (start < end) {
        if (pending_term) {
            if (*start == '(') depth++;
            else if (*start != '!') {
                char *term_end = start;
                while (term_end < end && !strchr("|&()", *term_end)) term_end++;
                if (!guide_term(start, term_end)) return 0;
                start = term_end;
                pending_term = 0;
                continue;
            }
        } else if (*start == ')' && depth) depth--;
        else if (*start == '|' || *start == '&') pending_term = 1;
        else return 0;
        start++;
    }
    return !pending_term && depth == 0;
}

static int guide_validate(struct berval *input, int enhanced)
{
    if (BER_BVISEMPTY(input) || memchr(input->bv_val, '\0', input->bv_len)) return LDAP_INVALID_SYNTAX;

    char *start = input->bv_val;
    char *end = start + input->bv_len;
    char *separator = memchr(start, '#', input->bv_len);
    if (separator) {
        char *oid_end = separator;
        while (start < oid_end && *start == ' ') start++;
        while (oid_end > start && oid_end[-1] == ' ') oid_end--;
        if (!guide_oid(start, oid_end)) return LDAP_INVALID_SYNTAX;
        start = separator + 1;
    } else if (enhanced) return LDAP_INVALID_SYNTAX;

    if (enhanced) {
        separator = memchr(start, '#', (size_t)(end - start));
        if (!separator) return LDAP_INVALID_SYNTAX;
        char *scope = separator + 1;
        while (scope < end && *scope == ' ') scope++;
        if (!guide_token(scope, end, "baseObject") && !guide_token(scope, end, "oneLevel") &&
            !guide_token(scope, end, "wholeSubtree")) return LDAP_INVALID_SYNTAX;
        end = separator;
        while (start < end && *start == ' ') start++;
        while (end > start && end[-1] == ' ') end--;
    }

    return guide_criteria(start, end) ? LDAP_SUCCESS : LDAP_INVALID_SYNTAX;
}

static int sph_guide_validate(Syntax *syntax, struct berval *input)
{
    (void)syntax;
    return guide_validate(input, 0);
}

static int sph_enhanced_guide_validate(Syntax *syntax, struct berval *input)
{
    (void)syntax;
    return guide_validate(input, 1);
}
