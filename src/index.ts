import { startServer } from "./server";

const server = startServer({
  hostname: process.env.NEISANDB_HOST,
  port: process.env.NEISANDB_PORT,
  maxRequestBodySize: process.env.NEISANDB_MAX_BODY_BYTES,
});

console.log(`neisandb running at ${server.url}`);

function shutdown() {
  server.close().catch((error) => {
    console.error("NeisanDB shutdown failed", error);
    process.exitCode = 1;
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
