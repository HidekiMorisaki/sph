# LDAP engine source and license record

The native engine pins OpenLDAP 2.6.16, Cyrus SASL 2.1.28, libsodium 1.0.22 and
GNU Libtool/libltdl 2.5.4.
GNU libidn 1.44 supplies the RFC 4013 SASLprep profile with Unicode 3.2 data.
Its library is selected under LGPL 3.0-or-later and dynamically linked. Original
LGPL/GPL texts, embedded notices, Unicode data grant and the original RFC table
license are retained. The source URL and digest identify the complete unmodified
library source for local rebuilds. The library may be replaced with an
interface-compatible modified shared library. SPH imposes no restriction on
reverse engineering for debugging such modifications. The separate GNU command
line tools and documentation are not installed into the engine.
`manifest.json` records official source archives, SHA-256 values and the exact
retained notices. The OpenLDAP archive also passed its published SHA3-512 value
and detached signature with the official download key. The signing fingerprint
identifies the verified signature. Personal owner trust was not asserted.

Original root grants and embedded copyright/license blocks are retained. The
embedded collections include unused platforms and plugins, so their presence
does not claim that every component is compiled. The engine selects MDB,
memberOf, reference integrity, sorting, synchronization, password policy and
Argon2, plus SASL PLAIN, SCRAM and MIT GSSAPI. The OpenSSL compatibility notice
is retained with its original license although its pre-1.1 implementation is
excluded when compiling against OpenSSL 3. The CC0 option applies to the
libsodium Argon2/BLAKE2 sources which offer it. Other original BSD/ISC grants
remain applicable.

SPH modifies Cyrus SASL's SCRAM plugin on 2026-11-16 to read/write the private
`sphScramVerifier` property instead of `authPassword`. The three string literals
are verified against the pinned original source before replacement. Original
copyrights and grants remain intact. The cryptographic implementation is
retained. SPH's UUID-derived schema OIDs identify an internal opaque octet-string
attribute. The attribute is separate from the RFC 3112 schema and mechanisms.
The SCRAM client applies the RFC 5802 Normalize operation through libidn
SASLprep, with the original password used if preparation fails or is empty.
The SPH credential generator requires successful non-empty preparation and
creates Argon2id and both SCRAM verifier sets together. Unusable input must
follow the common provider's password-reset path before migration.

SPH also modifies the reviewed OpenLDAP SASL source to register a TLS-only
PLAIN password callback. It checks the mapped authentication DN through the
same backend Bind path used for Simple Bind. Cyrus's explicit checkpass
callback is authoritative, including rejection, so rejected credentials cannot
fall through to an alternate password store. No plaintext auxprop value is
required. Original source digests and exact replacement boundaries are checked
by `ldap/prepare-openldap.mjs` and `ldap/prepare-sasl.mjs`. Modified source files
carry dated notices. The independent SPH callback is in `ldap/sph-plain-check.c`.

The OpenLDAP libldap SASL adapter is modified to supply RFC 5929 channel-binding
names and raw binding bytes. The upstream `ldap` name and prefixed byte format
are replaced with `tls-server-end-point` or `tls-unique` as explicitly selected.
As of 2026-11-22, the slapd SASL adapter supplies the SCRAM plugin with two
connection-specific binding types: `tls-server-end-point` and either
`tls-unique` for TLS 1.2 or `tls-exporter` for TLS 1.3. The Cyrus SCRAM plugin
selects and compares the value for the client's requested type. The internal
property is used only between slapd and the SCRAM plugin. A resumed TLS 1.2
session requires the extended master secret for SCRAM-PLUS.

As of 2026-11-22, the Cyrus SCRAM parser rejects an empty client nonce before
constructing its challenge. The Cyrus GSSAPI protected-data decoder rejects
any unwrap status other than complete success. The OpenLDAP SASL transport
uses the active layer's receive limit and stops on an oversized length header
before allocating or reading its payload.

As of 2026-11-22, OpenLDAP records the effective authorization identity after
request controls are processed. Cancel matches this identity for both active
operations and detached Sync searches. A Cancel with Proxy Authorization uses
the existing delegation checks before the operation owner is compared.

OpenLDAP's LDAP Bind decoder ignores the LDAP name field for SASL, as required
by RFC 4513. Simple Bind retains its DN validation. The preparation scripts
verify the hashes and patch boundaries of both pinned upstream sources and
preserve the original notices.

Kerberos plugins are retained under `sasl2-kerberos` and excluded from the
default plugin directory. An explicitly configured Kerberos deployment must
select them through its plugin path after realm, principal and keytab checks.

libltdl is dynamically linked. Its original LGPL text and source notices,
including the GNU Libtool special exception, are retained. Its unmodified
complete source archive is identified by URL and digest in the manifest.
The root GNU Libtool GPL text is also retained for the build tool. Compiler,
build-tool and upstream library executables are built locally.

This product includes software developed by Computing Services at Carnegie
Mellon University (http://www.cmu.edu/computing/).
This product includes software developed by the University of California,
Berkeley and its contributors. Credit is given to the University of Michigan
at Ann Arbor, the OpenLDAP Project, PADL Software Pty Ltd., and Pierangelo
Masarati for their respective contributions. The Cyrus SASL source contains
the RSA Data Security, Inc. MD5 Message-Digest Algorithm.
This product includes software developed by the OpenSSL Project for use in
the OpenSSL Toolkit (http://www.openssl.org/).
This product includes cryptographic software written by Eric Young
(eay@cryptsoft.com). This product includes software written by Tim Hudson
(tjh@cryptsoft.com).

SPH restricts the OpenLDAP SASL mechanism list to the adopted EXTERNAL, PLAIN,
SCRAM-SHA-256/512 and optional GSSAPI plugins. Native MIT Kerberos libraries
validate the configured keytab principal. The configuration helper selects
GSSAPI only after validation and retains a stable private replay cache.

MIT Kerberos and the existing Node/Alpine runtime originals are retained under
`../runtime/`. Third-party names identify components and authors. The source
distribution preserves notices and source locations. Built images and upstream
source archives are local build artifacts and are outside the published Git
distribution. Image redistribution requires its complete corresponding-source
and OS-package license review.

SPH also modifies the OpenLDAP server-sort value selector. Native and SPH
read permissions are checked against each normalized value before selecting
the least value among those the client can read. The pinned source hash and exact
replacement boundaries are checked in ldap/prepare-openldap.mjs. Upstream
copyright and license notices remain in the modified source.

As of 2026-11-22, result.c also returns a readable user attribute whose values
are all excluded by the Matched Values filter with an empty value set
(RFC 3876 section 2).

SPH propagates failed critical read-control results in OpenLDAP result.c to
the LDAP resultCode. The helper's error is retained when the backend aborts
the update. Its original hash and replacement boundaries are checked by the
same preparation script, and the modified source retains upstream notices.

SPH marks the CSN predicate generated internally by syncprov and evaluates
that predicate as an internal lookup. Client-supplied predicates keep their
normal access checks. The marker is cleared when an operation is allocated
or detached for persistence. Original operation.c, filterentry.c and syncprov.c
hashes and modification boundaries are checked by the preparation script.

SPH also modifies syncprov's detached-operation ownership and queued response
path. An immutable authorization snapshot is retained independently of the
request arena, checked before entry and cookie notifications, and released with
the detached operation. A failed queued search is unlinked before its final
release. Operation allocation clears the retained-context pointer. These
changes preserve upstream notices and use the same original-source hash and
exact-boundary checks in ldap/prepare-openldap.mjs.

For RFC 4533, persistent Sync sends a modified referral as a
SearchResultReference with its existing Sync State. Reference and entry
responses use their existing access checks.

SPH modifies dn.c to decode RFC 4514 hexadecimal AVAs for DirectoryString,
Country String, Printable String and IA5 String through the existing OpenSSL
ASN.1 implementation. Decoded values still pass native syntax and matching
validation. The original dn.c SHA-256 and replacement boundaries are pinned in
ldap/prepare-openldap.mjs. Original OpenLDAP notices remain in the modified
file, and the SPH helper is distributed as ldap/sph-dn-ber.c.

The helper also converts Integer, Boolean, OID, Bit String, Octet String,
Numeric String, Telephone Number and Generalized Time values. Octet String
non-UTF-8 and empty naming values use canonical BER so they remain readable
as LDAP DNs. schema_check.c reuses the decoder when checking those naming
values. The normalization tool loads the same NIS and SPH schema as the engine.

SPH enables the deprecated LDAP UTC Time syntax in OpenLDAP's schema_init.c.
As of 2026-11-22 it uses the native validator, which accepts local time without
a differential under RFC 4517 section 3.3.34. Generalized Time still requires
a timezone. The pinned SHA-256, source boundary check, and original notices
are retained.

SPH modifies OpenLDAP mods.c to use the existing OpenSSL BIGNUM library for
LDAP INTEGER Modify-Increment values. The source SHA-256 and replacement
boundaries are checked and the original license notices are retained.

SPH also modifies schema_check.c so a Modify that removes a distinguished
naming value returns RFC 4511 notAllowedOnRDN. Add and other naming checks keep
their existing result classification. Its original SHA-256 and exact edit
boundaries are checked in the same preparation script.
As of 2026-11-22, schema_check.c rejects an explicit Modify deletion of an
objectClass value that is a superclass of a remaining value. The check uses
the final state of the atomic Modify. An Add, or a Modify that changes
objectClass, also stores the superclasses implied by the remaining classes
(RFC 4512 section 3.3).

Product Compose initializes and supervises the LDAP engine and shared
credential services. The adopted protocol and interoperability scope passed
qualification, including an existing deployment upgrade and checkpoint recovery.

SPH also retains independently owned authorization snapshots in sssvlv.c sort
contexts. Continuations compare the freshly fetched identities, generations,
scopes and attribute policy before reading cached keys. A mismatch releases the
context and returns insufficientAccessRights. The existing snapshot callbacks
are shared with persistent Sync. Allocation and release follow the native sort
context lifecycle, with no policy network calls under the sort mutex. The same
pinned upstream hash, exact source boundaries and retained notices apply.

The SPH Root DSE response hook also omits controls registered statically by
OpenLDAP's optional ppolicy overlay while that backend is unconfigured in the
SPH runtime. The shared credential provider handles the product password
policy. This hook is SPH-owned code in ldap/sph-password.c and preserves the
existing TLS and configured-bridge conditions for Password Modify discovery.

SPH modifies limits.c to cap oversized noncritical paged-result requests at
the configured page limit. Oversized critical requests retain the native limit
response. The sssvlv.c continuation uses the current capped size. The original
source hashes and patch boundaries remain pinned in ldap/prepare-openldap.mjs,
and the modified files retain the upstream notices.

SPH modifies syncprov.c so a committed ModifyDN or Delete that moves or
removes a persistent Sync search base, or one of its ancestors, ends that
search with e-syncRefreshRequired. The search is unlinked and finished once,
including while the write or a queued response task still holds a reference.
While a queue task is sending, that task sends the final refresh-required or
canceled result after its current response, so no entry follows the result.
The base lookup after a committed write does not reuse the finished backend
transaction. Upstream notices, the original hash and exact boundaries remain.

As of 2026-11-22, SPH modifies libraries/libldap/tls_o.c to disable TLS session
tickets, TLS 1.2 renegotiation and TLS compression for every OpenSSL context
(RFC 9325 sections 3.3 to 3.5); sessions resume from the server cache.

As of 2026-11-22, back-mdb search.c names the dereferenced entry, not the alias,
when a search base found through an alias is a referral object (RFC 4511
section 4.1.10, RFC 3296 section 5.3).

As of 2026-11-22, SPH modifies back-mdb modrdn.c so a ModifyDN whose newSuperior
is a referral object returns affectsMultipleDSAs (RFC 3296 section 5.6).

As of 2026-11-22, SPH modifies referral.c so a rewritten referral keeps the
original percent-encoded URL extensions (RFC 4516 section 2.1); the pinned
upstream hash, exact boundaries and upstream notices apply.

SPH also modifies sssvlv.c for draft-ietf-ldapext-ldapv3-vlv-09 sections 6.1
and 6.2: virtualListViewResult uses sortControlMissing (60) and
offsetRangeError (61), byOffset rejects an offset below one, and a contextID is
accepted only for the connection and query that received it.

SPH also modifies sssvlv.c for RFC 2891 section 2. A critical sort that cannot
be performed returns unavailableCriticalExtension with the sort response
control; a noncritical one returns unsorted results and reports the reason.
As of 2026-11-22, an empty standalone sorted search omits the sort response
control. Paged and VLV searches retain their sort status.

SPH modifies back-mdb search.c, sssvlv.c and connection.c for RFC 2696 paged
results. A size-zero request returns an empty cookie and closes the set, sorted
continuations accept only the cookie most recently returned on the connection,
and Bind or StartTLS clears the connection's paged-result state. The same
pinned upstream hashes, exact source boundaries and retained notices apply.
