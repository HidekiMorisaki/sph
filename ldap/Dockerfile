# Native engine build. Service initialization and SPH authorization are added
# separately before this engine becomes an application service.
FROM node:22.24.0-alpine3.24@sha256:c61d3350ca158f233d0089b94230c2225bbad04cf25d7c7b9f7dd1a113ff8a75 AS node-base

FROM node-base AS build
RUN apk add --no-cache build-base 'openssl-dev>=3.5.10-r0' krb5-dev \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-*

ADD --checksum=sha256:51b93737bf62e8549b0e94dce0fba92169e31c8ecc160883460a9bdaa6d2c298 https://download.libsodium.org/libsodium/releases/libsodium-1.0.22.tar.bz2 /sources/libsodium.tar.bz2
ADD --checksum=sha256:7ccfc6abd01ed67c1a0924b353e526f1b766b21f42d4562ee635a8ebfc5bb38c https://github.com/cyrusimap/cyrus-sasl/releases/download/cyrus-sasl-2.1.28/cyrus-sasl-2.1.28.tar.gz /sources/cyrus-sasl.tar.gz
ADD --checksum=sha256:8d8452bc3f56aa7a392c62dd377733f83d1314eed6c52fe44028439a3bb4df18 https://www.openldap.org/software/download/OpenLDAP/openldap-release/openldap-2.6.16.tgz /sources/openldap.tgz
RUN tar -xjf /sources/libsodium.tar.bz2 -C /sources \
 && tar -xzf /sources/cyrus-sasl.tar.gz -C /sources \
 && tar -xzf /sources/openldap.tgz -C /sources
WORKDIR /sources/libsodium-1.0.22
RUN ./configure --prefix=/usr/local --disable-static \
 && make -j2 && make check && make install
ADD --checksum=sha256:499608bab3a65650a0ea52888c13a8deebe3f71408e319acd9ec52e02eb13959 https://ftp.gnu.org/gnu/libidn/libidn-1.44.tar.gz /sources/libidn.tar.gz
RUN tar -xzf /sources/libidn.tar.gz -C /sources
WORKDIR /sources/libidn-1.44
RUN ./configure --prefix=/usr/local --disable-static --disable-nls --disable-doc --disable-tld \
 && make -C lib/gl -j2 && make -C lib -j2 && make -C lib install
WORKDIR /sources/cyrus-sasl-2.1.28
COPY ldap/prepare-sasl.mjs /sources/prepare-sasl.mjs
RUN node /sources/prepare-sasl.mjs
# Cyrus 2.1.28 uses pre-C23 declarations and needs time.h on musl/GCC 15.
RUN CFLAGS='-O2 -std=gnu17 -include time.h' CPPFLAGS=-I/usr/local/include LDFLAGS=-L/usr/local/lib LIBS=-lidn \
      ./configure --prefix=/usr/local --libdir=/usr/local/lib \
      --with-plugindir=/usr/local/lib/sasl2 --with-configdir=/etc/sasl2 \
      --with-dblib=none --with-gss_impl=mit --enable-gssapi=/usr \
      --with-openssl=/usr --enable-scram --enable-plain \
      --disable-static --disable-sample --disable-cram --disable-digest \
      --disable-otp --disable-anon --disable-checkapop --disable-ntlm \
      --disable-sql --disable-ldapdb --without-saslauthd --without-authdaemond \
      --without-pam --without-des --without-rc4 \
 && make -j2 && make install
ADD --checksum=sha256:f81f5860666b0bc7d84baddefa60d1cb9fa6fceb2398cc3baca6afaa60266675 https://ftp.gnu.org/gnu/libtool/libtool-2.5.4.tar.xz /sources/libtool.tar.xz
RUN tar -xJf /sources/libtool.tar.xz -C /sources
WORKDIR /sources/libtool-2.5.4/libltdl
RUN ./configure --prefix=/usr/local --enable-ltdl-install --disable-static \
 && make -j2 && make install
WORKDIR /sources/openldap-2.6.16
COPY ldap/sph-plain-check.c /sources/openldap-2.6.16/servers/slapd/sph-plain-check.c
COPY ldap/sph-gate-link.c /sources/openldap-2.6.16/servers/slapd/sph-gate-link.c
COPY ldap/sph-stringprep.c /sources/openldap-2.6.16/servers/slapd/sph-stringprep.c
COPY ldap/sph-dn-ber.c /sources/openldap-2.6.16/servers/slapd/sph-dn-ber.c
COPY ldap/sph-guide.c /sources/openldap-2.6.16/servers/slapd/sph-guide.c
COPY ldap/prepare-openldap.mjs /sources/prepare-openldap.mjs
COPY ldap/sph-sync-cookie.c /sources/openldap-2.6.16/servers/slapd/overlays/sph-sync-cookie.c
RUN node /sources/prepare-openldap.mjs
RUN ac_cv_header_uuid_uuid_h=no CPPFLAGS=-I/usr/local/include LDFLAGS=-L/usr/local/lib LIBS='-lidn -lsodium' \
      ./configure --prefix=/usr/local --sysconfdir=/etc \
      --with-tls=openssl --with-cyrus-sasl --enable-modules \
      --disable-static --disable-cleartext --disable-backends --enable-mdb \
      --disable-overlays --enable-memberof --enable-refint \
      --enable-sssvlv --enable-syncprov --enable-ppolicy \
      --enable-argon2 --with-argon2=libsodium \
 && make depend \
 && make -C libraries -j2 && make -C clients -j2 && make -C servers -j2 \
 && make -C include install && make -C libraries install \
 && make -C clients install && make -C servers install
COPY ldap/sph-credentials.c /sources/sph-credentials.c
COPY ldap/sph-gate.c /sources/sph-gate.c
COPY ldap/sph-access.c /sources/sph-access.c
COPY ldap/sph-password.c /sources/sph-password.c
COPY ldap/sph-keytab-check.c /sources/sph-keytab-check.c
RUN cc -std=c17 -D_GNU_SOURCE -DSLAPD_IMPORT -O2 -Wall -Wextra -Werror -fPIC -shared \
      -I/sources/openldap-2.6.16/include -I/sources/openldap-2.6.16/servers/slapd \
      -I/usr/local/include /sources/sph-gate.c -L/usr/local/lib -lldap -llber -lsodium \
      -o /usr/local/libexec/openldap/sph-gate.so
RUN cc -std=c17 -O2 -Wall -Wextra -Werror -I/usr/local/include \
      /sources/sph-credentials.c -L/usr/local/lib -Wl,-rpath,/usr/local/lib \
      -lsodium -lidn -lcrypto -o /usr/local/bin/sph-credentials
RUN cc -std=c17 -O2 -Wall -Wextra -Werror /sources/sph-keytab-check.c \
      -lkrb5 -lk5crypto -o /usr/local/bin/sph-keytab-check

FROM node-base AS engine
RUN apk add --no-cache 'krb5-libs>=1.22.3-r0' 'zlib>=1.4-r0' 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' 'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx
COPY --from=build /usr/local/lib/ /usr/local/lib/
COPY --from=build /usr/local/bin/ldap* /usr/local/bin/
COPY --from=build /usr/local/bin/sph-credentials /usr/local/bin/sph-credentials
COPY --from=build /usr/local/bin/sph-keytab-check /usr/local/bin/sph-keytab-check
COPY --from=build /usr/local/sbin/slap* /usr/local/sbin/
COPY --from=build /usr/local/libexec/slapd /usr/local/libexec/slapd
COPY --from=build /usr/local/libexec/openldap/ /usr/local/libexec/openldap/
COPY --from=build /etc/openldap/schema/ /etc/openldap/schema/
COPY ldap/sph.schema /etc/openldap/schema/sph.schema
COPY ldap/normalization.conf /etc/openldap/normalization.conf
COPY ldap/runtime.mjs /app/runtime.mjs
COPY ldap/health.mjs /app/health.mjs
COPY ldap/authorization-bridge.mjs /app/authorization-bridge.mjs
COPY ldap/password-bridge.mjs /app/password-bridge.mjs
COPY ldap/kerberos.mjs /app/kerberos.mjs
COPY ldap/kerberos-profile.mjs /app/kerberos-profile.mjs
COPY ldap/protected-file.mjs /app/protected-file.mjs
COPY ldap/external-certificates.mjs /app/external-certificates.mjs
COPY ldap/credential-store.mjs /app/credential-store.mjs
COPY ldap/credential-service.mjs /app/credential-service.mjs
COPY ldap/mutual-tls-service.mjs /app/mutual-tls-service.mjs
COPY ldap/directory-store.mjs /app/directory-store.mjs
COPY licenses/ldap/ /licenses/ldap/
COPY licenses/runtime/ /licenses/runtime/
COPY LICENSE /LICENSE
# Kerberos mechanisms are loaded only after explicit realm/keytab configuration.
RUN mkdir /usr/local/lib/sasl2-kerberos \
 && mv /usr/local/lib/sasl2/libgssapiv2* /usr/local/lib/sasl2-kerberos/ \
 && mv /usr/local/lib/sasl2/libgs2* /usr/local/lib/sasl2-kerberos/
USER nobody
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 CMD ["node", "/app/health.mjs"]
CMD ["node", "/app/runtime.mjs"]

# The restore fallback needs only Node and builds without fetching OS packages.
FROM node-base AS checkpoint-node
RUN mkdir -p /checkpoint-node/lib /checkpoint-node/usr/lib /checkpoint-node/tmp \
 && chmod 1777 /checkpoint-node/tmp \
 && cp -L /lib/ld-musl-*.so.1 /checkpoint-node/lib/ \
 && cp -L /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /checkpoint-node/usr/lib/

FROM scratch AS checkpoint-reader
COPY --from=checkpoint-node /checkpoint-node/ /
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY licenses/runtime/ /licenses/runtime/
ENV PATH=/usr/local/bin
CMD ["node", "--version"]
COPY ldap/offline-snapshot.mjs /app/offline-snapshot.mjs
COPY ldap/offline-snapshot-cli.mjs /app/offline-snapshot-cli.mjs
COPY ldap/checkpoint-bundle.mjs /app/checkpoint-bundle.mjs
COPY ldap/checkpoint-bundle-cli.mjs /app/checkpoint-bundle-cli.mjs

# Installation is the owner of the private CA and the two peer configurations.
FROM engine AS initialization
HEALTHCHECK NONE
USER root
RUN apk add --no-cache 'openssl>=3.5.10-r0'
COPY ldap/initialize.mjs /app/initialize.mjs
COPY ldap/install-kerberos-profile.mjs /app/install-kerberos-profile.mjs
COPY ldap/api-environment.mjs /app/api-environment.mjs
COPY --from=checkpoint-reader /app/ /app/
CMD ["node", "/app/initialize.mjs"]

# Certificate and KDC test tools are confined to the isolated test image.
FROM engine AS verification
HEALTHCHECK NONE
USER root
RUN apk add --no-cache openssl 'krb5>=1.22.3-r0' 'krb5-server>=1.22.3-r0'
USER nobody
