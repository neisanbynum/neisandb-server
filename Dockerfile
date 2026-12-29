# Development
FROM golang:1.26-bookworm AS development

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .

EXPOSE 7400

CMD ["go", "run", "./cmd/neisand"]


# Build
FROM development AS builder

RUN CGO_ENABLED=0 go build \
    -trimpath \
    -o /bin/neisand \
    ./cmd/neisand


# Runtime
FROM debian:bookworm-slim AS runtime

RUN groupadd --system neisan \
    && useradd --system --gid neisan neisan \
    && mkdir -p /var/lib/neisan \
    && chown neisan:neisan /var/lib/neisan

COPY --from=builder /bin/neisandb /usr/local/bin/neisand

USER neisan

VOLUME ["/var/lib/neisan"]

EXPOSE 7400

ENTRYPOINT ["neisandb"]