import { loadConfig, runtimeEnvironmentFromArgs } from "@closedloop/config";
import { createApiApp } from "./app.js";
import { PostgresApiServices } from "./postgres-services.js";

const runtimeEnvironment = runtimeEnvironmentFromArgs(process.argv);
const config = loadConfig();
const connectionString = process.env.DATABASE_URL;

if (connectionString === undefined || connectionString.length === 0) {
  throw new Error("DATABASE_URL is required");
}

const services = new PostgresApiServices({ config, connectionString });
const app = await createApiApp({
  config,
  runtimeEnvironment,
  services,
  ...(process.env.INTERNAL_API_TOKEN === undefined
    ? {}
    : { internalApiToken: process.env.INTERNAL_API_TOKEN }),
});

const port = Number(process.env.PORT ?? config.http.defaultPort);
const host = config.http.host;

await app.listen({ host, port });

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, "Stopping ClosedLoop API");
  await app.close();
  await services.close();
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
