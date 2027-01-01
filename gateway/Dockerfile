FROM golang:1.26.12-alpine3.24@sha256:331a6c8bb44067c328e5bf9b1dece056b1583432ece8f14fd160166c12fc98ef AS build
ENV CGO_ENABLED=0 GOTOOLCHAIN=local
WORKDIR /src
COPY gateway/go.mod gateway/go.sum ./
RUN go mod download && go mod verify
# Backport the JOSE API renames from smallstep/certificates v0.31.0.
RUN cd /go/pkg/mod/github.com/smallstep/certificates@v0.30.2/authority/provisioner \
 && echo "44555f3094cff9ad088f6f47bf70bdd2718146cb40382a5f6caef9fe154d8e69  aws.go" | sha256sum -c - \
 && echo "200f4f9fc40dc79dfacfb8e5411ebc7fb2b894c8d2bd8a300088b455b918bbeb  azure.go" | sha256sum -c - \
 && echo "830a70c021c1058f6a5bf00ec3a128b883cdf1bf36338f163670ae629844b5b2  oidc.go" | sha256sum -c - \
 && echo "527fbc84613fbb7221b738550b8c170bd9d0974c0070943b3370191a317129ee  ../../acme/challenge.go" | sha256sum -c - \
 && sed -i '1i// SPH: use go-jose v4 serialization as in certificates v0.31.0.' aws.go \
 && sed -i 's/Claims(payload)\.CompactSerialize()/Claims(payload).Serialize()/' aws.go \
 && sed -i '1i// SPH: use go-jose v4 audience field as in certificates v0.31.0.' azure.go oidc.go ../../acme/challenge.go \
 && sed -i 's/^\([[:space:]]*\)Audience: /\1AnyAudience: /' azure.go oidc.go ../../acme/challenge.go
COPY gateway/main.go ./
RUN go build -mod=readonly -trimpath -tags nobadger,nomysql,nopgx -ldflags '-w -s' -o /out/caddy . \
 && go version -m /out/caddy > /tmp/caddy-modules \
 && grep -Eq '^[[:space:]]+dep[[:space:]]+github.com/go-jose/go-jose/v4[[:space:]]+v4[.]1[.]9[[:space:]]' /tmp/caddy-modules \
 && ! grep -F 'github.com/go-jose/go-jose/v3' /tmp/caddy-modules \
 && for signal in log metric trace; do \
      version=v1.48.0; if [ "$signal" = log ]; then version=v0.24.0; fi; \
      for transport in grpc http; do \
        module="go.opentelemetry.io/otel/exporters/otlp/otlp${signal}/otlp${signal}${transport}"; \
        awk -v mod="$module" -v ver="$version" '$1 == "dep" && $2 == mod && $3 == ver { found = 1 } END { exit !found }' /tmp/caddy-modules || exit 1; \
      done; \
    done

FROM alpine:3.24.4@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS certificates
RUN apk add --no-cache ca-certificates-bundle=20261020-r0

FROM scratch
COPY --from=build /out/caddy /usr/bin/caddy
COPY --from=certificates /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY licenses/caddy/ /licenses/
ENV XDG_DATA_HOME=/data XDG_CONFIG_HOME=/config HOME=/data
EXPOSE 80 443
ENTRYPOINT ["/usr/bin/caddy"]
CMD ["run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
