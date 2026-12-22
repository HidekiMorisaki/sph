# PostgreSQL runtime security rebuild

PostgreSQL remains 16.16 on the digest-pinned Alpine 3.24 image. No schema or
migration changes are made. gosu 1.19 is rebuilt from the original source using
Go 1.26.12. SPH changes only its module selection to moby/sys/user 0.4.1,
which bounds passwd/group parsing; x/sys is updated to 0.44.0. The exact go.mod/go.sum
are retained under `gosu/`. No gosu or module executable source is modified.
Their Apache 2.0/BSD/patent originals and Go's license/patent originals are
retained in `gosu-1.19.txt`. The build checks module integrity and verifies the
version and privilege change to nobody. The original database entry point is
preserved.

The image installs Alpine 3.24's libxml2 2.13.9-r5 or a later signed package.
The Alpine security database records the CVE-2026-6732 and CVE-2026-86140 fixes
at revisions r2 and r4. Original MIT text and dict.c/list.c copyright notices
are retained in `libxml2-2.13.9.txt`.

Package scanners can use the installed libxml2 package revision. Runtime
verification compares the actual gosu binary and Go version with the image
digest. Exercise PostgreSQL XML validation and XPath and verify a complete
private checkpoint restore before normal-local container recreation.

The additional runtime originals and exact source hashes are recorded in
`runtime-manifest.json`. zlib is 1.4, krb5-libs 1.22.5 and libxslt 1.1.43-r4.
The Alpine OpenSSL libraries start at 3.5.10-r0. The full common review and
redistribution boundary are in `../../licenses/runtime/README.md`.
