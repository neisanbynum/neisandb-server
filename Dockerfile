# Development
FROM oven/bun:1 AS development

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        python3 \
        make \
        g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock ./

RUN bun install --frozen-lockfile

COPY tsconfig.json ./
COPY src/ ./src/

ENV NODE_ENV=development
ENV NEISANDB_DATA_DIR=/var/lib/neisandb
ENV NEISANDB_PORT=7400
ENV NEISANDB_HOST=0.0.0.0

EXPOSE 7400

CMD ["bun", "--watch", "src/index.ts"]


# Production dependencies
FROM development AS dependencies

RUN bun install --frozen-lockfile --production


# Runtime
FROM oven/bun:1-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV NEISANDB_DATA_DIR=/var/lib/neisandb
ENV NEISANDB_PORT=7400
ENV NEISANDB_HOST=0.0.0.0

RUN mkdir -p /var/lib/neisandb \
    && chown bun:bun /var/lib/neisandb

COPY --from=dependencies /app/node_modules ./node_modules
COPY --chown=bun:bun package.json tsconfig.json ./
COPY --chown=bun:bun src/ ./src/

USER bun

VOLUME ["/var/lib/neisandb"]

EXPOSE 7400

CMD ["bun", "src/index.ts"]