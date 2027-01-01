# Gateway runtime license record

The gateway builds Caddy v2.11.9 using the official entry point and Go 1.26.12.
The v0.11.0 gateway uses go.step.sm/crypto v0.92.0 and go-jose v4.1.9.
The Docker build checks the final binary and rejects a linked go-jose v3.
The v3 notices are historical. The v4 upgrade includes the five upstream
fixes released in v4.1.7 and replaces the earlier v3 backports.

SPH adapts the pinned smallstep/certificates v0.30.2 source at build time.
The changes follow [v0.31.0](https://github.com/smallstep/certificates/tree/v0.31.0):
use Serialize in the AWS provisioner, and AnyAudience for the Azure and OIDC
provisioners and ACME challenge validation. Each source is checked by SHA-256
before modification and marked with an SPH comment. The original Apache-2.0
license remains in the notices. The Go module lock and manifest identify the
updated dependency archives. Their license, attribution and notice files
are byte-identical to the previously retained originals.

The CA certificate bundle still comes from the exact official Alpine image
pinned in `gateway/Dockerfile`. Alpine utilities and shared libraries are not
copied into the scratch runtime. The final image includes this directory
under `/licenses`. Caddy uses Apache License 2.0; Go and x/net retain their
BSD-style license text. The CA data comes from Alpine's
`ca-certificates` 20261020-r0 (MPL-2.0 and MIT).

[`THIRD_PARTY_NOTICES.txt`](THIRD_PARTY_NOTICES.txt) retains the versioned
license and notice text taken from the exact Go module source archives, Caddy,
Go, and the CA data's stated licenses. [`manifest.json`](manifest.json) records
each component's version, source archive URL, source filename, and SHA-256 of
the original notice file. The original module archives remain available at
those URLs. The CA data's source archive is available at its recorded URL;
its SHA-512 is
`d28eb01751b1a914ffb5d8cb99e662f0a35a95148c21dcf98de1ab3108b54db9714a99472d07715023867f4f76a21f2a79a2bc1c7e9876ce5167fdd865ad2dd7`.
The MPL-2.0 text was obtained from
<https://www.mozilla.org/en-US/MPL/2.0/>. The MIT text was obtained from the
SPDX license text repository. No upstream license or notice text has been
edited; section headings in the bundle identify the source of each text.

When changing the binary, modules, toolchain or pinned image, repeat the runtime inventory, inspect the
actual versioned source archives and license obligations, and regenerate this
record before distributing the new image.

The 2026-11-14 update selects x/net 0.62.0, x/crypto 0.59.0, chi 5.5.0,
compress 1.20.4 and their required x/sync, x/sys, x/term and x/text versions.
All exact-version original/nested notices and patent grants are retained in
`security-updates-2026-11-14.txt`; their archive/notice hashes and sources are in
`manifest.json`. Original baseline notices remain as historical attribution.
The v0.10.0 update uses x/net 0.64.0 and x/crypto 0.60.0. Their exact
archive notices are retained in `security-updates-2026-12-11.txt`; the Go standard-library
and patent originals are the adjacent 1.26.12 files.

The v0.12.0 gateway pins the OpenTelemetry OTLP log exporters to v0.24.0
and the metric and trace exporters to v1.48.0. The Docker build checks
both HTTP and gRPC for each signal in the compiled binary. The 23 changed
modules include backoff/v7 and the slim OTLP protocol module. SPH uses
these modules without modifying their sources.

The manifest records the module archive and notice hashes for this update.
The existing `THIRD_PARTY_NOTICES.txt` contains all 28 upstream files from
the 23 modules, including the Go Authors' BSD terms in OpenTelemetry and
grpc-gateway, the Go patent grant, the gRPC authors and notice, and the
MIT and Apache terms and notice for YAML. Identical texts are reused across
versions, including the MIT text for backoff and Apache 2.0 for slim OTLP.
The version headings in the original bundle identify where each copy came
from. Use the manifest for the corresponding versions in this build.

[`caddy-adaptations.txt`](caddy-adaptations.txt) supplies additional
copyright and license notices for upstream adaptations in Caddy v2.11.9.
