# Development
FROM golang:1.26-bookworm AS development
WORKDIR /app

COPY go.mod go.sum* ./
RUN go mod download

COPY cmd/ ./cmd/
COPY internal/ ./internal/

EXPOSE 7400
CMD ["go", "run", "./cmd/neisandb"]

# Build
FROM development AS builder
RUN --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -o /out/neisandb ./cmd/neisandb

# Production
FROM debian:bookworm-slim AS runtime
RUN install -d -o 10001 -g 10001 /var/lib/neisandb
COPY --from=builder /out/neisandb /usr/local/bin/neisandb

USER 10001:10001
VOLUME ["/var/lib/neisandb"]
EXPOSE 7400
ENTRYPOINT ["/usr/local/bin/neisandb"]