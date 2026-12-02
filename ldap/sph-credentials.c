/* SPH credential material generator.
 * Input is a bounded UTF-8 password on stdin. Output is a single JSON object
 * containing only random-salted verifiers. The caller must pipe and protect
 * both streams. No password is accepted in argv, environment or a file path.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <stdint.h>
#include <sodium.h>
#include <stringprep.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>

#define MAX_PASSWORD_BYTES 4096
#define SCRAM_ITERATIONS 65536

/* Private framed input for hash verification. Exit 0 means a match, 1 means
 * no match and 2 means invalid input. The input never appears in diagnostics. */
static int verify_hashes(int normalize)
{
    unsigned char input[8192], header[4];
    char *prepared = NULL;
    size_t length = 0, password_length, offset;
    ssize_t count;
    int result = 2, hashes = 0;
    while ((count = read(STDIN_FILENO, input + length, sizeof(input) - length)) > 0) {
        length += (size_t)count;
        if (length == sizeof(input)) goto done;
    }
    if (count < 0 || length < 6) goto done;
    memcpy(header, input, 4);
    password_length = (size_t)header[0] << 24 | (size_t)header[1] << 16 |
        (size_t)header[2] << 8 | (size_t)header[3];
    if (!password_length || password_length > MAX_PASSWORD_BYTES || password_length + 5 > length ||
        memchr(input + 4, 0, password_length)) goto done;
    /* The separator byte is part of this private protocol, not the password. */
    if (input[password_length + 4] != 0) goto done;
    if (normalize && (stringprep_profile((char *)input + 4, &prepared, "SASLprep", STRINGPREP_NO_UNASSIGNED)
        != STRINGPREP_OK || !prepared || !prepared[0])) goto done;
    offset = password_length + 5;
    result = 1;
    while (offset < length) {
        unsigned char *end = memchr(input + offset, '\n', length - offset);
        size_t hash_length;
        if (!end || ++hashes > 10) { result = 2; goto done; }
        hash_length = (size_t)(end - (input + offset));
        if (hash_length < 80 || hash_length > 200 ||
            memchr(input + offset, 0, hash_length) ||
            strncmp((char *)input + offset, "$argon2id$v=19$m=65536,t=3,p=1$", 29) != 0) {
            result = 2; goto done;
        }
        *end = 0;
        if (crypto_pwhash_str_verify((char *)input + offset,
            normalize ? prepared : (char *)input + 4,
            normalize ? strlen(prepared) : password_length) == 0) result = 0;
        offset += hash_length + 1;
    }
    if (!hashes) result = 2;
done:
    if (prepared) { sodium_memzero(prepared, strlen(prepared)); free(prepared); }
    sodium_memzero(input, sizeof(input));
    return result;
}

static int scram(const char *password, const EVP_MD *digest,
    const char *name, char output[512])
{
    unsigned char salt[24], salted[EVP_MAX_MD_SIZE], client[EVP_MAX_MD_SIZE];
    unsigned char stored[EVP_MAX_MD_SIZE], server[EVP_MAX_MD_SIZE];
    char salt64[40], stored64[100], server64[100];
    unsigned int client_length = 0, stored_length = 0, server_length = 0;
    int length = EVP_MD_get_size(digest);
    int result = 0;
    randombytes_buf(salt, sizeof(salt));
    if (length <= 0 || length > EVP_MAX_MD_SIZE) goto cleanup;
    if (PKCS5_PBKDF2_HMAC(password, (int)strlen(password), salt, sizeof(salt),
        SCRAM_ITERATIONS, digest, length, salted) != 1) goto cleanup;
    if (!HMAC(digest, salted, length, (const unsigned char *)"Client Key", 10,
        client, &client_length)) goto cleanup;
    if (EVP_Digest(client, client_length, stored, &stored_length, digest, NULL) != 1)
        goto cleanup;
    if (!HMAC(digest, salted, length, (const unsigned char *)"Server Key", 10,
        server, &server_length)) goto cleanup;
    sodium_bin2base64(salt64, sizeof(salt64), salt, sizeof(salt), sodium_base64_VARIANT_ORIGINAL);
    sodium_bin2base64(stored64, sizeof(stored64), stored, stored_length, sodium_base64_VARIANT_ORIGINAL);
    sodium_bin2base64(server64, sizeof(server64), server, server_length, sodium_base64_VARIANT_ORIGINAL);
    result = snprintf(output, 512, "%s$%d:%s$%s:%s", name, SCRAM_ITERATIONS,
        salt64, stored64, server64) > 0;
cleanup:
    sodium_memzero(salted, sizeof(salted));
    sodium_memzero(client, sizeof(client));
    sodium_memzero(stored, sizeof(stored));
    sodium_memzero(server, sizeof(server));
    return result;
}

int main(int argc, char *argv[])
{
    char *password = NULL, *prepared = NULL;
    char hash[crypto_pwhash_STRBYTES] = {0};
    char history[crypto_pwhash_STRBYTES] = {0};
    char sha256[512] = {0}, sha512[512] = {0};
    size_t length = 0;
    ssize_t count;
    int result = 1;
    if (sodium_init() < 0) return 1;
    if (argc == 2 && strcmp(argv[1], "--check-history") == 0) return verify_hashes(1);
    if (argc == 2 && strcmp(argv[1], "--verify-password") == 0) return verify_hashes(0);
    if (argc != 1) return 2;
    password = sodium_malloc(MAX_PASSWORD_BYTES + 1);
    if (!password) return 1;
    while ((count = read(STDIN_FILENO, password + length, MAX_PASSWORD_BYTES + 1 - length)) > 0) {
        length += (size_t)count;
        if (length > MAX_PASSWORD_BYTES) goto cleanup;
    }
    if (count < 0 || length == 0 || memchr(password, 0, length)) goto cleanup;
    password[length] = 0;
    if (stringprep_profile(password, &prepared, "SASLprep", STRINGPREP_NO_UNASSIGNED)
        != STRINGPREP_OK || !prepared || !prepared[0] || strlen(prepared) > MAX_PASSWORD_BYTES)
        goto cleanup;
    if (crypto_pwhash_str_alg(hash, password, length, 3, 64 * 1024 * 1024,
        crypto_pwhash_ALG_ARGON2ID13) != 0) goto cleanup;
    if (crypto_pwhash_str_alg(history, prepared, strlen(prepared), 3, 64 * 1024 * 1024,
        crypto_pwhash_ALG_ARGON2ID13) != 0) goto cleanup;
    if (!scram(prepared, EVP_sha256(), "SCRAM-SHA-256", sha256) ||
        !scram(prepared, EVP_sha512(), "SCRAM-SHA-512", sha512)) goto cleanup;
    if (printf("{\"userPassword\":\"{ARGON2}%s\",\"historyHash\":\"%s\",\"scramVerifiers\":[\"%s\",\"%s\"],\"normalizationChanged\":%s}\n",
        hash, history, sha256, sha512, strcmp(password, prepared) ? "true" : "false") < 0)
        goto cleanup;
    result = 0;
cleanup:
    if (prepared) { sodium_memzero(prepared, strlen(prepared)); free(prepared); }
    sodium_free(password);
    sodium_memzero(hash, sizeof(hash));
    sodium_memzero(history, sizeof(history));
    sodium_memzero(sha256, sizeof(sha256));
    sodium_memzero(sha512, sizeof(sha512));
    if (result) fputs("Credential material could not be generated.\n", stderr);
    return result;
}
