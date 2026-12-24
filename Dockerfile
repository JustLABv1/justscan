# Rebuild the pinned scanner release with patched transitive dependencies.
FROM golang:1.27.5-bookworm AS trivy-bin
ARG TRIVY_VERSION=v0.76.1
RUN go mod download github.com/aquasecurity/trivy@${TRIVY_VERSION} \
    && cp -a /go/pkg/mod/github.com/aquasecurity/trivy@${TRIVY_VERSION} /src \
    && chmod -R u+w /src
WORKDIR /src
RUN go get github.com/go-jose/go-jose/v4@v4.1.6 oras.land/oras-go/v2@v2.6.4 \
    github.com/containerd/containerd/v2@v2.4.2 golang.org/x/net@v0.64.0 github.com/klauspost/compress@v1.20.2 \
    && CGO_ENABLED=0 go build -trimpath \
    -ldflags="-s -w -X github.com/aquasecurity/trivy/pkg/version/app.ver=${TRIVY_VERSION#v}" \
    -o /usr/local/bin/trivy ./cmd/trivy

# Stage 1: Build the frontend
FROM node:26.13.1-alpine3.24 AS frontend-builder
USER root
WORKDIR /app/frontend

RUN npm install -g pnpm

COPY services/frontend/package.json services/frontend/pnpm-lock.yaml services/frontend/pnpm-workspace.yaml ./
RUN pnpm install

COPY services/frontend/ ./

ARG NEXT_PUBLIC_API_URL=""
ARG APP_VERSION=dev
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_APP_VERSION=$APP_VERSION
ENV NEXT_TELEMETRY_DISABLED=1

RUN pnpm run build

# Stage 2: Build the documentation service
FROM node:26.13.1-alpine3.24 AS docs-builder
USER root
WORKDIR /app/docs

RUN npm install -g pnpm

COPY services/docs/package.json services/docs/pnpm-lock.yaml services/docs/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY services/docs/ ./

ENV NEXT_TELEMETRY_DISABLED=1

RUN pnpm run build

# Stage 3: Build the backend
FROM golang:1.27.5-bookworm AS backend-builder
WORKDIR /app/backend
COPY services/backend/go.mod services/backend/go.sum ./
RUN go mod download
COPY services/backend/ ./
ARG APP_VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X main.version=${APP_VERSION}" -o justscan-backend
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o justscan-mcp ./cmd/justscan-mcp

FROM backend-builder AS helm-builder

# Build Helm under the backend module graph so the patched oras-go version
# selected by JustScan is also used by the runtime Helm CLI.
RUN CGO_ENABLED=0 go build -mod=mod -trimpath -ldflags="-s -w" -o /out/helm helm.sh/helm/v4/cmd/helm

# Stage 4: Create the final image
# Copy only Node into the runtime so npm, Yarn, and headers add no layers.
FROM alpine:3.25 AS runner
COPY --from=frontend-builder /usr/local/bin/node /usr/local/bin/node
WORKDIR /app

# Require the fixed curl release for CVE-2026-92392 (pulled in by Git).
# Require fixed BusyBox packages for CVE-2026-124747.
# Temporarily allow the fixed OpenSSL libraries from Alpine 3.22.
# Remove the repository exception once Alpine 3.24 ships 3.5.9-r2 or newer.
RUN apk add --upgrade --no-cache \
    --repository "@openssl-fix https://dl-cdn.alpinelinux.org/alpine/v3.22/main" \
    "busybox>=1.38.0-r12" \
    "busybox-binsh>=1.38.0-r12" \
    "ssl_client>=1.38.0-r12" \
    ca-certificates \
    libstdc++ \
    libatomic \
    git \
    "libcurl>=8.23.0-r0" \
    tini \
    postgresql-client \
    tzdata \
    "libcrypto3@openssl-fix>=3.5.9-r2" \
    "libssl3@openssl-fix>=3.5.9-r2"

# Fail the build if the target architecture is missing a Node runtime library.
RUN node --version

COPY --from=trivy-bin /usr/local/bin/trivy /usr/local/bin/trivy
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
COPY --from=helm-builder /out/helm /usr/local/bin/helm

# Create user and group
RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs

# Copy the backend binary
COPY --from=backend-builder /app/backend/justscan-backend /app/
COPY --from=backend-builder /app/backend/justscan-mcp /app/

# Copy the frontend build
COPY --from=frontend-builder /app/frontend/public /app/public

# Set the correct permission for prerender cache
RUN mkdir .next \
    && chown nextjs:nodejs .next

# Automatically leverage output traces to reduce image size
COPY --from=frontend-builder --chown=nextjs:nodejs /app/frontend/.next/standalone ./
COPY --from=frontend-builder --chown=nextjs:nodejs /app/frontend/.next/static ./.next/static

# Copy the documentation standalone server into its own directory so it can
# run beside the frontend process on an internal port.
COPY --from=docs-builder --chown=nextjs:nodejs /app/docs/public /app/docs/public
COPY --from=docs-builder --chown=nextjs:nodejs /app/docs/.next/standalone /app/docs/
COPY --from=docs-builder --chown=nextjs:nodejs /app/docs/.next/static /app/docs/.next/static

RUN chown -R nextjs:nodejs /app

RUN mkdir -p /etc/justscan \
    && chown -R nextjs:nodejs /etc/justscan

RUN mkdir -p /app/data \
    && chown -R nextjs:nodejs /app/data

RUN chmod +x /app/docker-entrypoint.sh

# Set environment variables
ENV NODE_ENV=production
ENV TRIVY_CACHE_DIR=/app/data/trivy-cache

VOLUME [ "/etc/justscan", "/app/data" ]

# Expose ports
EXPOSE 8080 3000 3001

USER nextjs

# Use tini as the entrypoint
ENTRYPOINT ["/sbin/tini", "--", "/app/docker-entrypoint.sh"]

# Start the backend, frontend, and documentation service.
CMD ["sh", "-c", "./justscan-backend --config /etc/justscan/config.yaml & PORT=3001 HOSTNAME=0.0.0.0 node /app/docs/server.js & node /app/server.js"]
