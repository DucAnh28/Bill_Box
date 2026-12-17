# Stage 1: Build React + Vite SPA
FROM node:22-alpine AS web-builder
WORKDIR /src/web

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@10 --activate
COPY web/package.json web/pnpm-lock.yaml* web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile || pnpm install
COPY web/ ./
RUN pnpm run build

# Stage 2: Build Pure-Go (CGO_ENABLED=0) single binary with embedded web/dist
FROM golang:alpine AS go-builder
WORKDIR /src/backend

ENV GOTOOLCHAIN=auto
ENV CGO_ENABLED=0

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/ ./
COPY --from=web-builder /src/web/dist/ ./webdist/

RUN go build -trimpath -ldflags="-s -w" -o /bin/billbox ./cmd/billbox

# Stage 3: Minimal non-root runtime (~25 MB RAM)
FROM alpine:3.21 AS runtime
RUN apk add --no-cache ca-certificates tzdata \
    && adduser -D -u 10001 billbox \
    && mkdir -p /app/data/uploads \
    && chown -R billbox:billbox /app

WORKDIR /app
COPY --from=go-builder /bin/billbox /bin/billbox

USER billbox
EXPOSE 8095
ENV PORT=8095
ENV UPLOAD_DIR=/app/data/uploads

ENTRYPOINT ["/bin/billbox"]
