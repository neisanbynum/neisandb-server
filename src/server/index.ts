import { IndexNotFoundError, IndexRequiredError } from "@collection/errors";
import { DatabaseManager } from "@engine";
import {
  DisposedLockerError,
  LockError,
  LockQueueFullError,
  LockTimeoutError,
} from "@locking/errors";
import { DisposedError } from "@utils/errors";
import { NormalizedNameSchema } from "@utils/naming";
import * as z from "zod/v4";
import { operations } from "./operations";

const config = z.object({
  hostname: z.string().trim().min(1).default("127.0.0.1"),
  port: z.coerce.number().int().min(0).max(65535).default(7400),
  maxRequestBodySize: z.coerce
    .number()
    .int()
    .positive()
    .default(1024 * 1024),
});

function failure(
  status: number,
  code: string,
  headers?: Record<string, string>,
) {
  return Response.json({ error: { code } }, { status, headers });
}

function handleError(error: unknown) {
  if (error instanceof z.ZodError)
    return Response.json(
      {
        error: {
          code: "INVALID_REQUEST",
          issues: error.issues.map(({ path, code }) => ({ path, code })),
        },
      },
      { status: 400 },
    );
  if (error instanceof LockTimeoutError) return failure(409, "LOCK_TIMEOUT");
  if (error instanceof LockError) return failure(409, "LOCKED");
  if (error instanceof LockQueueFullError) return failure(429, "QUEUE_FULL");
  if (error instanceof DisposedError || error instanceof DisposedLockerError) {
    return failure(503, "UNAVAILABLE");
  }
  if (
    error instanceof TypeError &&
    error.message.startsWith("Cannot traverse non-object property")
  ) {
    return failure(400, "INVALID_UPDATE_PATH");
  }
  if (error instanceof IndexRequiredError) {
    return failure(400, "INDEX_REQUIRED");
  }

  if (error instanceof IndexNotFoundError) {
    return failure(404, "INDEX_NOT_FOUND");
  }
  if (error && typeof error === "object" && "status" in error) {
    if (error.status === 409) return failure(409, "CONFLICT");
    if (error.status === 404) return failure(404, "NOT_FOUND");
    if (error.status === 400) return failure(400, "INVALID_REQUEST");
  }
  console.error("NeisanDB operation failed", error);
  return failure(500, "INTERNAL_ERROR");
}

export function startServer(
  options: z.input<typeof config> = {},
  manager = new DatabaseManager(),
) {
  const shutdown = new AbortController();
  const server = Bun.serve({
    ...config.parse(options),
    // Acquisition can wait up to 60 seconds.
    idleTimeout: 75,
    development: false,
    routes: {
      "/health": () => Response.json({ data: { status: "ok" } }),
      "/v1/:database/:collection/:operation": async (req) => {
        const { operation, database, collection } = req.params;
        if (!Object.hasOwn(operations, operation))
          return failure(404, "NOT_FOUND");
        if (req.method !== "POST")
          return failure(405, "METHOD_NOT_ALLOWED", { Allow: "POST" });
        if (
          req.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() !== "application/json"
        )
          return failure(415, "JSON_REQUIRED");
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return failure(400, "INVALID_JSON");
        }
        try {
          const db = NormalizedNameSchema.parse(database);
          const name = NormalizedNameSchema.parse(collection);
          const signal =
            operation === "acquire"
              ? AbortSignal.any([req.signal, shutdown.signal])
              : req.signal;
          const run = operations[operation as keyof typeof operations];
          const data = await run(
            () => manager.database(db).collection(name),
            body,
            signal,
          );
          if (data === false || (operation === "update" && data === null))
            return failure(409, "INVALID_LOCK");
          return Response.json({ data });
        } catch (error) {
          if (shutdown.signal.aborted) return failure(503, "UNAVAILABLE");
          if (req.signal.aborted) return failure(499, "CANCELLED");
          return handleError(error);
        }
      },
    },
    fetch: () => failure(404, "NOT_FOUND"),
    error: handleError,
  });
  let closing: Promise<void> | undefined;
  function close() {
    if (!closing) {
      shutdown.abort();
      closing = server.stop(false).then(() => manager.close());
    }
    return closing;
  }
  return { url: server.url, close, [Symbol.asyncDispose]: close };
}
