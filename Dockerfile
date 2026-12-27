FROM node:24-bookworm-slim AS web
WORKDIR /src
RUN npm install -g pnpm@12.21.0
COPY . .
RUN pnpm install --filter '@wengu/web...' --frozen-lockfile && \
    pnpm --filter @wengu/runtime build:frame && pnpm --filter @wengu/web build

FROM golang:1.25-bookworm AS server
WORKDIR /src
COPY apps/server/go.mod apps/server/go.sum apps/server/*.go ./
COPY --from=web /src/apps/web/dist/ web/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /wengu-server . && mkdir -p /data

FROM scratch
COPY --from=server /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=server /wengu-server /wengu-server
COPY --from=server --chown=10001:10001 /data /data
ENV WENGU_HOST=0.0.0.0 WENGU_DATA=/data SQLITE_TMPDIR=/data
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/wengu-server"]
