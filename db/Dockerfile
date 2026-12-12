FROM golang:1.26.12-alpine3.24@sha256:331a6c8bb44067c328e5bf9b1dece056b1583432ece8f14fd160166c12fc98ef AS gosu
ENV CGO_ENABLED=0 GOTOOLCHAIN=local
ADD --checksum=sha256:cd9719b775dbfedae53923c9b0dc792b66d42c51e0b36652ed6f747fbadc0164 https://github.com/tianon/gosu/archive/refs/tags/1.19.tar.gz /src/gosu.tar.gz
RUN mkdir /build && tar -xzf /src/gosu.tar.gz -C /build --strip-components=1
WORKDIR /build
# SPH: retain gosu source, update the reviewed passwd/group parser dependency.
COPY gosu/go.mod gosu/go.sum ./
RUN go mod download && go mod verify && go build -mod=readonly -trimpath -buildvcs=false -ldflags '-w' -o /out/gosu . \
 && /out/gosu --version && /out/gosu nobody id

FROM postgres:16.16-alpine3.24@sha256:0adbf25a9e96d38823bb813f3ac0ed41fadb665c88f1df7fe6dbfb060cbdc106
RUN apk add --no-cache 'zlib>=1.4-r0' 'krb5-libs>=1.22.3-r0' 'libxslt>=1.1.43-r4' \
    'libxml2>=2.13.9-r5' 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' 'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
 && rm -f /usr/local/bin/gosu
COPY --from=gosu /out/gosu /usr/local/bin/gosu
ENV TZ=Asia/Tokyo
COPY licenses/ /licenses/
