/* Validate the configured service principal through the native MIT library.
 * The keytab path and principal are metadata. No key bytes leave this process.
 */
#include <krb5.h>
#include <string.h>

int main(int argc, char *argv[])
{
    krb5_context context = NULL;
    krb5_keytab keytab = NULL;
    krb5_principal principal = NULL;
    krb5_kt_cursor cursor;
    krb5_keytab_entry entry;
    krb5_error_code status;
    int found = 0, iterating = 0;
    if (argc != 3 || argv[1][0] != '/' || strlen(argv[1]) > 4096 || strlen(argv[2]) > 512) return 1;
    if (krb5_init_context(&context) != 0) return 1;
    if (krb5_parse_name(context, argv[2], &principal) != 0) goto done;
    if (krb5_kt_resolve(context, argv[1], &keytab) != 0) goto done;
    if (krb5_kt_start_seq_get(context, keytab, &cursor) != 0) goto done;
    iterating = 1;
    while ((status = krb5_kt_next_entry(context, keytab, &entry, &cursor)) == 0) {
        if (krb5_principal_compare(context, principal, entry.principal) &&
            krb5_c_valid_enctype(entry.key.enctype)) found = 1;
        krb5_free_keytab_entry_contents(context, &entry);
    }
    if (status != KRB5_KT_END) found = 0;
done:
    if (iterating) krb5_kt_end_seq_get(context, keytab, &cursor);
    if (keytab) krb5_kt_close(context, keytab);
    if (principal) krb5_free_principal(context, principal);
    krb5_free_context(context);
    return found ? 0 : 1;
}
